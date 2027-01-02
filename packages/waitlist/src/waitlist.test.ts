import { createEmailVerificationToken } from 'better-auth/api'
import { adminSinceField, policies } from '@admin-kit/core'
import { describe, expect, it, vi } from 'vitest'
import { waitlist } from './plugin'
import { createHarness } from './test-harness'

const statusOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return (error as { statusCode?: number }).statusCode
  }
  return 200
}

async function withAdmin<const P extends ReturnType<typeof waitlist<any>>>(
  plugin: P,
  authOptions?: Parameters<typeof createHarness>[1],
) {
  const h = await createHarness(plugin, authOptions)
  const adminHeaders = await h.sessionFor('boss@example.com', 'admin')
  return { ...h, adminHeaders }
}

describe('join and status', () => {
  it('is idempotent per normalized email and fires onJoin once, with a status token', async () => {
    const onJoin = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onJoin } }))

    const first = await h.auth.api.waitlistJoin({ body: { email: '  Ada@Example.COM ' } })
    const again = await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })

    expect(first).toEqual({ ok: true })
    expect(again).toEqual({ ok: true })
    expect(onJoin).toHaveBeenCalledTimes(1)
    expect(onJoin.mock.calls[0]![0].entry).toMatchObject({ email: 'ada@example.com', position: 1 })
    expect(onJoin.mock.calls[0]![0].statusToken).toEqual(expect.any(String))

    const { total } = await h.auth.api.waitlistStats({ headers: h.adminHeaders })
    expect(total).toBe(1)
  })

  it('stays idempotent when the same email joins concurrently', async () => {
    const onJoin = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onJoin } }))

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        h.auth.api.waitlistJoin({ body: { email: 'race@example.com' } }),
      ),
    )

    expect(results).toEqual(Array.from({ length: 5 }, () => ({ ok: true })))
    expect(onJoin).toHaveBeenCalledTimes(1)
    const { total } = await h.auth.api.waitlistStats({ headers: h.adminHeaders })
    expect(total).toBe(1)
  })

  it('answers join the same for a new, a known and a decided email', async () => {
    const h = await withAdmin(waitlist())
    const raw = async (email: string) => {
      const res = await h.post('/waitlist/join', { email })
      return { status: res.status, body: await res.text() }
    }
    await raw('known@example.com')
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    await h.auth.api.waitlistReject({ headers: h.adminHeaders, body: { id: entries[0]!.id } })

    const known = await raw('KNOWN@example.com')
    const fresh = await raw('fresh@example.com')

    expect(known).toEqual(fresh)
    expect(JSON.parse(known.body)).toEqual({ ok: true })
  })

  it('does not answer status for an email, so it cannot be used to enumerate', async () => {
    const h = await withAdmin(waitlist())
    await h.auth.api.waitlistJoin({ body: { email: 'known@example.com' } })
    const get = (query: string) =>
      h.auth.handler(new Request(`${h.ORIGIN}/api/auth/waitlist/status?${query}`))

    const known = await get('email=known@example.com')
    const unknown = await get('email=unknown@example.com')

    expect(known.status).toBe(401)
    expect(unknown.status).toBe(401)
    expect(await known.text()).toEqual(await unknown.text())
  })

  it('does not let a status answer be cached, refusals included', async () => {
    const tokens: string[] = []
    const h = await withAdmin(
      waitlist({
        referrals: true,
        hooks: { onJoin: ({ statusToken }) => void tokens.push(statusToken) },
      }),
    )
    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })

    for (const query of [`token=${tokens[0]}`, '', `token=${'x'.repeat(5000)}`]) {
      const response = await h.auth.handler(
        new Request(`${h.ORIGIN}/api/auth/waitlist/status?${query}`),
      )
      expect(response.headers.get('cache-control'), query.slice(0, 20)).toBe('private, no-store')
    }
  })

  it('reports status and position to the holder of the token sent on join', async () => {
    const tokens: Record<string, string> = {}
    const h = await withAdmin(
      waitlist({
        hooks: { onJoin: ({ entry, statusToken }) => void (tokens[entry.email] = statusToken) },
      }),
    )
    await h.auth.api.waitlistJoin({ body: { email: 'a@example.com' } })
    await h.auth.api.waitlistJoin({ body: { email: 'b@example.com' } })

    expect(await h.auth.api.waitlistStatus({ query: { token: tokens['b@example.com']! } })).toEqual(
      { email: 'b@example.com', status: 'pending', position: 2 },
    )

    const [body, signature] = tokens['a@example.com']!.split('.')
    const forged = `${body!.slice(0, -2)}xx.${signature}`
    expect(await statusOf(h.auth.api.waitlistStatus({ query: { token: forged } }))).toBe(400)
    expect(await statusOf(h.auth.api.waitlistStatus({ query: { token: 'nonsense' } }))).toBe(400)
  })

  it('refuses an expired token', async () => {
    const tokens: string[] = []
    const h = await withAdmin(
      waitlist({
        statusTokenExpiresIn: -1,
        hooks: { onJoin: ({ statusToken }) => void tokens.push(statusToken) },
      }),
    )
    await h.auth.api.waitlistJoin({ body: { email: 'a@example.com' } })
    expect(await statusOf(h.auth.api.waitlistStatus({ query: { token: tokens[0]! } }))).toBe(400)
  })

  it('reports a signed-in user their own entry once their email is verified', async () => {
    const h = await withAdmin(waitlist())
    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })
    const unverified = await h.sessionFor('ada@example.com')
    expect(await statusOf(h.auth.api.waitlistStatus({ headers: unverified, query: {} }))).toBe(403)

    await h.verifyEmail('ada@example.com')
    expect(await h.auth.api.waitlistStatus({ headers: unverified, query: {} })).toMatchObject({
      email: 'ada@example.com',
      status: 'pending',
    })
    const stranger = await h.verifiedSessionFor('stranger@example.com')
    expect(await statusOf(h.auth.api.waitlistStatus({ headers: stranger, query: {} }))).toBe(404)
  })

  it('rejects an invalid email', async () => {
    const h = await withAdmin(waitlist())
    expect(await statusOf(h.auth.api.waitlistJoin({ body: { email: 'not-an-email' } }))).toBe(400)
  })

  it('answers a filled honeypot like a success but stores nothing', async () => {
    const onJoin = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onJoin } }))

    const res = await h.post('/waitlist/join', { email: 'bot@example.com', website: 'http://spam' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(onJoin).not.toHaveBeenCalled()
    expect((await h.auth.api.waitlistStats({ headers: h.adminHeaders })).total).toBe(0)
  })

  it('rate-limits join per IP when the host enables the limiter', async () => {
    const h = await withAdmin(waitlist({ rateLimit: { join: { window: 60, max: 3 } } }), {
      rateLimit: { enabled: true, storage: 'memory' },
    })
    const ip = { 'x-forwarded-for': '203.0.113.7' }

    const statuses: number[] = []
    for (let i = 0; i < 5; i++) {
      statuses.push((await h.post('/waitlist/join', { email: `p${i}@example.com` }, ip)).status)
    }

    expect(statuses).toEqual([200, 200, 200, 429, 429])
    const other = await h.post(
      '/waitlist/join',
      { email: 'q@example.com' },
      { 'x-forwarded-for': '198.51.100.9' },
    )
    expect(other.status).toBe(200)
  })
})

describe('rate-limit IP warning', () => {
  const logged = () => {
    const log = vi.fn()
    return {
      log,
      warnings: () =>
        log.mock.calls.filter(
          ([level, message]) => level === 'warn' && String(message).startsWith('admin-kit:'),
        ),
    }
  }

  it('warns once at startup when the limiter is on and no IP header is configured', async () => {
    const { log, warnings } = logged()
    const h = await createHarness(waitlist(), {
      rateLimit: { enabled: true, storage: 'memory' },
      logger: { level: 'warn', log },
    })
    await h.auth.$context
    expect(warnings()).toHaveLength(1)
    expect(String(warnings()[0]?.[1])).toMatch(/ipAddressHeaders/)
  })

  it('stays silent when the host names the header its edge sets', async () => {
    const { log, warnings } = logged()
    const h = await createHarness(waitlist(), {
      rateLimit: { enabled: true, storage: 'memory' },
      advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
      logger: { level: 'warn', log },
    })
    await h.auth.$context
    expect(warnings()).toEqual([])
  })
})

describe('custom names', () => {
  it('renames the table and columns without changing the API shape', async () => {
    const h = await withAdmin(
      waitlist({
        schema: {
          waitlistEntry: {
            modelName: 'early_list',
            fields: { email: 'email_address', createdAt: 'joined_at', userId: 'account_id' },
          },
        },
      }),
    )

    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com', source: 'landing' } })

    const columns = h.sqlite.prepare('PRAGMA table_info(early_list)').all() as { name: string }[]
    const names = columns.map((c) => c.name)
    expect(names).toEqual(expect.arrayContaining(['email_address', 'joined_at', 'account_id']))
    expect(names).not.toContain('email')
    expect(
      h.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'waitlistEntry'").all(),
    ).toEqual([])

    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(entries[0]).toMatchObject({
      email: 'ada@example.com',
      source: 'landing',
      status: 'pending',
    })
    expect(Object.keys(entries[0]!)).toEqual(
      expect.arrayContaining(['email', 'createdAt', 'userId']),
    )
  })

  it('refuses an extra field that shadows a field the kit owns', () => {
    expect(() => waitlist({ additionalFields: { status: { type: 'string' } } })).toThrow(/collides/)
  })
})

const plugin = (onJoin = vi.fn()) =>
  waitlist({
    additionalFields: {
      plan: { type: ['free', 'pro'], required: true, label: 'Plan' },
      company: { type: 'string' },
      seats: { type: 'number' },
      newsletter: { type: 'boolean' },
      invitedAt: { type: 'date' },
      orgId: { type: 'string', references: { model: 'session' } },
    },
    hooks: { onJoin },
  })

it('validates, stores, lists and passes them to hooks', async () => {
  const onJoin = vi.fn()
  const h = await withAdmin(plugin(onJoin))

  await h.auth.api.waitlistJoin({
    body: {
      email: 'ada@example.com',
      plan: 'pro',
      company: 'Analytical Engines',
      seats: 4,
      newsletter: true,
      invitedAt: '2026-01-02T03:04:05.000Z',
    },
  })

  const expected = { plan: 'pro', company: 'Analytical Engines', seats: 4, newsletter: true }
  expect(onJoin.mock.calls[0]![0].entry).toMatchObject(expected)
  expect(onJoin.mock.calls[0]![0].entry.invitedAt).toEqual(new Date('2026-01-02T03:04:05.000Z'))
  const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
  expect(entries[0]).toMatchObject(expected)
})

describe('additional fields', () => {
  it('rejects a bad enum value, a wrong type and a missing required field', async () => {
    const h = await withAdmin(plugin())
    const join = (body: Record<string, unknown>) =>
      statusOf(h.auth.api.waitlistJoin({ body: { email: 'x@example.com', ...body } as never }))

    expect(await join({ plan: 'enterprise' })).toBe(400)
    expect(await join({ plan: 'free', seats: 'many' })).toBe(400)
    expect(await join({})).toBe(400)
    expect(await join({ plan: 'free' })).toBe(200)
  })

  it('refuses a reference field on the public join, and keeps it out of the public form', async () => {
    const h = await withAdmin(plugin())
    const userId = (h.sqlite.prepare('SELECT id FROM user').get() as { id: string }).id

    const res = await h.post('/waitlist/join', {
      email: 'x@example.com',
      plan: 'free',
      orgId: userId,
    })

    expect(res.status).toBe(400)
    expect((await h.auth.api.waitlistStats({ headers: h.adminHeaders })).total).toBe(0)
    const { fields } = await h.auth.api.waitlistFields({})
    expect(fields.map((field) => field.name)).not.toContain('orgId')
    const config = await h.auth.api.waitlistConfig({ headers: h.adminHeaders })
    expect(config.fields.map((field) => field.name)).toContain('orgId')
  })

  it('refuses a required reference field at startup', () => {
    expect(() =>
      waitlist({
        additionalFields: {
          orgId: { type: 'string', required: true, references: { model: 'user' } },
        },
      }),
    ).toThrow(/untrusted input/)
  })

  it('describes the fields to the panel through the config endpoint', async () => {
    const h = await withAdmin(plugin())
    const config = await h.auth.api.waitlistConfig({ headers: h.adminHeaders })
    expect(config.fields).toContainEqual({
      name: 'plan',
      label: 'Plan',
      type: 'enum',
      required: true,
      options: ['free', 'pro'],
    })
    expect(config.fields).toContainEqual({
      name: 'seats',
      label: 'seats',
      type: 'number',
      required: false,
    })
  })
})

describe('public fields endpoint', () => {
  it('describes the fields without a session and exposes nothing else', async () => {
    const h = await withAdmin(plugin())
    const response = await h.auth.api.waitlistFields({})
    expect(response.fields.map((field) => field.name)).toContain('plan')
    // The honeypot name stays out: a bot that read it could skip the trap.
    expect(Object.keys(response)).toEqual(['fields'])
    expect(JSON.stringify(response)).not.toContain('website')
  })
})

describe('relation to the user on sign-up', () => {
  it('completes an approved entry, links the user and fires onComplete once', async () => {
    const onComplete = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onComplete } }))
    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: entries[0]!.id } })

    await h.signUp('Ada@Example.com', 'Ada')
    await h.verifyEmail('ada@example.com')

    const after = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    const user = h.sqlite.prepare('SELECT id FROM user WHERE email = ?').get('ada@example.com') as {
      id: string
    }
    expect(after.entries[0]).toMatchObject({ status: 'completed', userId: user.id })
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete.mock.calls[0]![0]).toMatchObject({
      entry: { email: 'ada@example.com', status: 'completed' },
      user: { id: user.id, email: 'ada@example.com' },
    })
  })

  it('links the user but keeps a pending entry pending', async () => {
    const onComplete = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onComplete } }))
    await h.auth.api.waitlistJoin({ body: { email: 'eve@example.com' } })

    await h.signUp('eve@example.com')
    await h.verifyEmail('eve@example.com')

    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(entries[0]!.status).toBe('pending')
    expect(entries[0]!.userId).toEqual(expect.any(String))
    expect(onComplete).not.toHaveBeenCalled()
  })

  it('does not let an unverified sign-up take an approved entry', async () => {
    const onComplete = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onComplete } }))
    await h.auth.api.waitlistJoin({ body: { email: 'victim@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: entries[0]!.id } })

    // Anyone can sign up with the invitee's address; the email is not verified.
    await h.signUp('victim@example.com', 'Attacker')

    const after = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(after.entries[0]).toMatchObject({ status: 'approved', userId: null })
    expect(onComplete).not.toHaveBeenCalled()
  })

  it('does not link a pending entry to an unverified sign-up', async () => {
    const h = await withAdmin(waitlist())
    await h.auth.api.waitlistJoin({ body: { email: 'eve@example.com' } })
    await h.signUp('eve@example.com')
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(entries[0]!.userId).toBeNull()
  })

  it('completes the entry when the verification link is followed', async () => {
    const onComplete = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onComplete } }))
    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: entries[0]!.id } })
    await h.signUp('ada@example.com', 'Ada')
    expect(onComplete).not.toHaveBeenCalled()

    const context = await h.auth.$context
    const token = await createEmailVerificationToken(context.secret, 'ada@example.com')
    const verified = await h.auth.handler(
      new Request(`${h.ORIGIN}/api/auth/verify-email?token=${token}`),
    )
    expect(verified.status).toBeLessThan(400)

    const after = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(after.entries[0]).toMatchObject({ status: 'completed', userId: expect.any(String) })
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('keeps the old behaviour when the host opts out of requireVerifiedEmail', async () => {
    const onComplete = vi.fn()
    const h = await withAdmin(waitlist({ requireVerifiedEmail: false, hooks: { onComplete } }))
    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: entries[0]!.id } })

    await h.signUp('ada@example.com')

    const after = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(after.entries[0]!.status).toBe('completed')
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('ignores sign-ups that are not on the waitlist', async () => {
    const onComplete = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onComplete } }))
    await h.signUp('stranger@example.com')
    expect(onComplete).not.toHaveBeenCalled()
  })
})

const calls = (h: Awaited<ReturnType<typeof withAdmin>>, headers?: Headers) => ({
  config: () => h.auth.api.waitlistConfig({ headers }),
  list: () => h.auth.api.waitlistList({ headers, query: {} }),
  stats: () => h.auth.api.waitlistStats({ headers }),
  approve: () => h.auth.api.waitlistApprove({ headers, body: { id: 'x' } }),
  reject: () => h.auth.api.waitlistReject({ headers, body: { id: 'x' } }),
  bulkApprove: () => h.auth.api.waitlistBulkApprove({ headers, body: { ids: ['x'] } }),
  bulkReject: () => h.auth.api.waitlistBulkReject({ headers, body: { ids: ['x'] } }),
  runAction: () =>
    h.auth.api.waitlistRunAction({ headers, body: { actionId: 'noop', ids: ['x'] } }),
})

describe('admin access', () => {
  it('answers 403 to a signed-in non-admin on every admin endpoint', async () => {
    const h = await withAdmin(waitlist())
    const member = await h.sessionFor('member@example.com')
    for (const [name, call] of Object.entries(calls(h, member))) {
      expect(await statusOf(call()), name).toBe(403)
    }
  })

  it('answers 401 to a request without a session', async () => {
    const h = await withAdmin(waitlist())
    for (const [name, call] of Object.entries(calls(h))) {
      expect(await statusOf(call()), name).toBe(401)
    }
  })

  it('accepts a custom admin predicate instead of the role', async () => {
    const h = await createHarness(
      waitlist({ isAdmin: ({ user }) => user.email.endsWith('@niway.dev') }),
    )
    const staff = await h.sessionFor('ops@niway.dev')
    const other = await h.sessionFor('ops@example.com', 'admin')

    expect((await h.auth.api.waitlistStats({ headers: staff })).total).toBe(0)
    expect(await statusOf(h.auth.api.waitlistStats({ headers: other }))).toBe(403)
  })

  it('honours the admin plugin adminUserIds for a user without the admin role', async () => {
    const h = await createHarness(waitlist(), {}, { adminUserIds: ['listed-admin'] })
    const listed = await h.sessionFor('ops@example.com')
    const other = await h.sessionFor('other@example.com')
    // Give the signed-up user the id the admin plugin lists.
    h.sqlite.exec('PRAGMA foreign_keys = OFF')
    for (const table of ['session', 'account']) {
      h.sqlite
        .prepare(
          `UPDATE ${table} SET userId = 'listed-admin' WHERE userId = (SELECT id FROM user WHERE email = ?)`,
        )
        .run('ops@example.com')
    }
    h.sqlite.prepare("UPDATE user SET id = 'listed-admin' WHERE email = ?").run('ops@example.com')

    expect((await h.auth.api.waitlistStats({ headers: listed })).total).toBe(0)
    expect(await statusOf(h.auth.api.waitlistStats({ headers: other }))).toBe(403)
  })

  it('reads the role fresh, so a demoted admin loses access despite the cookie cache', async () => {
    const h = await createHarness(waitlist(), {
      session: { cookieCache: { enabled: true, maxAge: 300 } },
    })
    await h.signUp('boss@example.com')
    h.sqlite.prepare("UPDATE user SET role = 'admin' WHERE email = ?").run('boss@example.com')
    const signIn = await h.post('/sign-in/email', {
      email: 'boss@example.com',
      password: h.PASSWORD,
    })
    const headers = new Headers({
      cookie: signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; '),
    })
    expect((await h.auth.api.waitlistStats({ headers })).total).toBe(0)

    h.sqlite.prepare("UPDATE user SET role = 'user' WHERE email = ?").run('boss@example.com')

    expect(await statusOf(h.auth.api.waitlistStats({ headers }))).toBe(403)
  })
})

describe('access policies', () => {
  const bodyOf = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      return (error as { body?: Record<string, unknown> }).body
    }
    return undefined
  }
  const withSince = async (access: Parameters<typeof waitlist>[0] = {}) => {
    const h = await createHarness(waitlist(access), {
      user: { additionalFields: adminSinceField() },
    })
    return { ...h, adminHeaders: new Headers() }
  }

  it('grants a user whose adminSince is set and denies one where it is null', async () => {
    const h = await withSince({ access: { policies: [policies.adminSince()] } })
    const boss = await h.sessionFor('boss@example.com')
    h.sqlite
      .prepare('UPDATE user SET adminSince = ? WHERE email = ?')
      .run(Date.now() - 1000, 'boss@example.com')
    const member = await h.sessionFor('member@example.com')

    expect((await h.auth.api.waitlistStats({ headers: boss })).total).toBe(0)
    expect(await statusOf(h.auth.api.waitlistStats({ headers: member }))).toBe(403)
  })

  it('answers 403 with the denying policy in the body, on every admin endpoint', async () => {
    const h = await withSince({ access: { policies: [policies.users(['nobody'])] } })
    const member = await h.sessionFor('member@example.com')
    for (const [name, call] of Object.entries(calls(h, member))) {
      expect(await bodyOf(call()), name).toMatchObject({
        code: 'POLICY_DENIED',
        policy: 'users',
      })
    }
  })

  it('reaches the client as a 403 JSON body with policy', async () => {
    const h = await withSince({ access: { policies: [policies.emailDomains(['niway.dev'])] } })
    const member = await h.sessionFor('member@example.com')
    const response = await h.auth.handler(
      new Request(`${h.ORIGIN}/api/auth/waitlist/stats`, { headers: member }),
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'POLICY_DENIED', policy: 'email-domains' })
  })

  it('refuses isAdmin and access together, and an empty chain, at construction', () => {
    expect(() =>
      waitlist({ isAdmin: () => true, access: { policies: [policies.adminSince()] } }),
    ).toThrow(/either/)
    expect(() => waitlist({ access: { policies: [] } })).toThrow(/empty/)
  })
})

async function seeded(options: Parameters<typeof waitlist>[0] = {}, count = 3) {
  const h = await withAdmin(waitlist(options))
  for (let i = 1; i <= count; i++) {
    await h.auth.api.waitlistJoin({ body: { email: `p${i}@example.com` } })
  }
  const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
  return { ...h, ids: entries.map((e) => e.id) }
}

describe('lifecycle and hooks', () => {
  it('fires onApprove once even when approvals race', async () => {
    const onApprove = vi.fn()
    const h = await seeded({ hooks: { onApprove } }, 1)

    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () =>
        statusOf(h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: h.ids[0]! } })),
      ),
    )

    expect(outcomes.filter((s) => s === 200)).toHaveLength(1)
    expect(outcomes.filter((s) => s === 409)).toHaveLength(4)
    expect(onApprove).toHaveBeenCalledTimes(1)
    expect(onApprove.mock.calls[0]![0]).toMatchObject({
      entry: { status: 'approved' },
      actor: { email: 'boss@example.com' },
    })
  })

  it('does not let a decided entry change its mind', async () => {
    const onApprove = vi.fn()
    const onReject = vi.fn()
    const h = await seeded({ hooks: { onApprove, onReject } }, 1)

    await h.auth.api.waitlistReject({ headers: h.adminHeaders, body: { id: h.ids[0]! } })
    const again = statusOf(
      h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: h.ids[0]! } }),
    )

    expect(await again).toBe(409)
    expect(onReject).toHaveBeenCalledTimes(1)
    expect(onApprove).not.toHaveBeenCalled()
  })

  it('answers 404 for an unknown entry', async () => {
    const h = await seeded({}, 0)
    expect(
      await statusOf(h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: 'nope' } })),
    ).toBe(404)
  })

  it('keeps the transition when a hook throws', async () => {
    const onApprove = vi.fn().mockRejectedValue(new Error('smtp down'))
    const h = await seeded({ hooks: { onApprove } }, 1)

    const res = await h.auth.api.waitlistApprove({
      headers: h.adminHeaders,
      body: { id: h.ids[0]! },
    })

    expect(res.entry).toMatchObject({ status: 'approved' })
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('bulk-approves, reporting skipped and missing ids, with one hook per entry', async () => {
    const onApprove = vi.fn()
    const h = await seeded({ hooks: { onApprove } }, 4)
    await h.auth.api.waitlistReject({ headers: h.adminHeaders, body: { id: h.ids[3]! } })

    const result = await h.auth.api.waitlistBulkApprove({
      headers: h.adminHeaders,
      body: { ids: [h.ids[0]!, h.ids[1]!, h.ids[1]!, h.ids[2]!, h.ids[3]!, 'missing'] },
    })

    expect(result.updated.map((e) => e.id)).toEqual([h.ids[0], h.ids[1], h.ids[2]])
    expect(result.skipped).toEqual([{ id: h.ids[3], status: 'rejected' }])
    expect(result.notFound).toEqual(['missing'])
    expect(onApprove).toHaveBeenCalledTimes(3)
    expect(await h.auth.api.waitlistStats({ headers: h.adminHeaders })).toEqual({
      total: 4,
      pending: 0,
      approved: 3,
      rejected: 1,
      completed: 0,
    })
  })

  it('bulk-rejects', async () => {
    const onReject = vi.fn()
    const h = await seeded({ hooks: { onReject } }, 3)
    const result = await h.auth.api.waitlistBulkReject({
      headers: h.adminHeaders,
      body: { ids: h.ids },
    })
    expect(result.updated).toHaveLength(3)
    expect(onReject).toHaveBeenCalledTimes(3)
  })
})

describe('list and stats', () => {
  it('filters, searches, sorts and paginates', async () => {
    const h = await withAdmin(waitlist())
    for (const [email, source, locale] of [
      ['ana@example.com', 'landing', 'es'],
      ['bob@example.com', 'landing', 'en'],
      ['cy@other.org', 'referral', 'en'],
    ] as const) {
      await h.auth.api.waitlistJoin({ body: { email, source, locale } })
    }
    const list = (query: Record<string, string | number>) =>
      h.auth.api.waitlistList({ headers: h.adminHeaders, query: query as never })

    expect((await list({ source: 'landing' })).total).toBe(2)
    expect((await list({ locale: 'en', search: 'EXAMPLE' })).entries.map((e) => e.email)).toEqual([
      'bob@example.com',
    ])
    expect(
      (await list({ sortBy: 'email', sortDirection: 'desc' })).entries.map((e) => e.email),
    ).toEqual(['cy@other.org', 'bob@example.com', 'ana@example.com'])
    const page = await list({ limit: 1, offset: 1 })
    expect(page).toMatchObject({ total: 3, limit: 1, offset: 1 })
    expect(page.entries.map((e) => e.email)).toEqual(['bob@example.com'])
    expect(await statusOf(list({ sortBy: 'password' }))).toBe(400)
  })
})

const setup = async () => {
  const seen: string[] = []
  const h = await withAdmin(
    waitlist({
      actions: [
        { id: 'tag', label: 'Tag', bulk: true, handler: (entry) => void seen.push(entry.email) },
        {
          id: 'invite',
          label: 'Send invite',
          handler: (entry) => void seen.push(`invite:${entry.email}`),
        },
        {
          id: 'boom',
          label: 'Boom',
          handler: () => {
            throw new Error('exploded')
          },
        },
      ],
    }),
  )
  await h.auth.api.waitlistJoin({ body: { email: 'a@example.com' } })
  await h.auth.api.waitlistJoin({ body: { email: 'b@example.com' } })
  const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
  return { ...h, seen, ids: entries.map((e) => e.id) }
}

describe('admin actions', () => {
  it('describes the actions without their handlers', async () => {
    const h = await setup()
    const config = await h.auth.api.waitlistConfig({ headers: h.adminHeaders })
    expect(config.actions).toEqual([
      { id: 'tag', label: 'Tag', bulk: true },
      { id: 'invite', label: 'Send invite', bulk: false },
      { id: 'boom', label: 'Boom', bulk: false },
    ])
  })

  it('runs a bulk action on every selected entry', async () => {
    const h = await setup()
    const { results } = await h.auth.api.waitlistRunAction({
      headers: h.adminHeaders,
      body: { actionId: 'tag', ids: h.ids },
    })
    expect(results.every((r) => r.ok)).toBe(true)
    expect(h.seen).toEqual(['a@example.com', 'b@example.com'])
  })

  it('refuses a multi-selection for a non-bulk action', async () => {
    const h = await setup()
    const call = h.auth.api.waitlistRunAction({
      headers: h.adminHeaders,
      body: { actionId: 'invite', ids: h.ids },
    })
    expect(await statusOf(call)).toBe(400)
    expect(h.seen).toEqual([])
  })

  it('reports a failing handler per entry and 404s an unknown action', async () => {
    const h = await setup()
    const { results } = await h.auth.api.waitlistRunAction({
      headers: h.adminHeaders,
      body: { actionId: 'boom', ids: [h.ids[0]!] },
    })
    expect(results).toEqual([{ id: h.ids[0], ok: false, error: 'exploded' }])
    expect(
      await statusOf(
        h.auth.api.waitlistRunAction({
          headers: h.adminHeaders,
          body: { actionId: 'nope', ids: h.ids },
        }),
      ),
    ).toBe(404)
  })

  it('rejects duplicate or malformed action ids at startup', () => {
    const action = { label: 'x', handler: () => {} }
    expect(() =>
      waitlist({
        actions: [
          { id: 'a', ...action },
          { id: 'a', ...action },
        ],
      }),
    ).toThrow(/duplicate/)
    expect(() => waitlist({ actions: [{ id: 'Not Kebab', ...action }] })).toThrow(/kebab-case/)
  })
})

describe('server-only fields', () => {
  const serverOnly = (hooks: Parameters<typeof waitlist>[0] = {}) =>
    waitlist({
      additionalFields: {
        company: { type: 'string' },
        inviteSentAt: { type: 'date', input: false, label: 'Invite sent' },
        lastError: { type: 'string', input: false },
      },
      ...hooks,
    })

  it('refuses a server-only field on the public join, and keeps it out of the public form', async () => {
    const h = await withAdmin(serverOnly())

    const res = await h.post('/waitlist/join', {
      email: 'x@example.com',
      lastError: 'forged',
    })

    expect(res.status).toBe(400)
    expect((await h.auth.api.waitlistStats({ headers: h.adminHeaders })).total).toBe(0)
    const { fields } = await h.auth.api.waitlistFields({})
    expect(fields.map((field) => field.name)).toEqual(['company'])
    const config = await h.auth.api.waitlistConfig({ headers: h.adminHeaders })
    expect(config.fields.map((field) => field.name)).toEqual([
      'company',
      'inviteSentAt',
      'lastError',
    ])
  })

  it('refuses a required server-only field at startup', () => {
    expect(() =>
      waitlist({
        additionalFields: { inviteSentAt: { type: 'date', required: true, input: false } },
      }),
    ).toThrow(/server-only/)
  })

  it('lets onApprove write server-only state back with ctx.patch', async () => {
    const sentAt = new Date('2026-12-20T10:00:00Z')
    const h = await withAdmin(
      serverOnly({
        hooks: {
          onApprove: async (_payload, ctx) => {
            await ctx.patch({ inviteSentAt: sentAt, lastError: null })
          },
        },
      }),
    )
    await h.auth.api.waitlistJoin({ body: { email: 'a@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })

    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: entries[0]!.id } })

    const after = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(after.entries[0]).toMatchObject({ status: 'approved', lastError: null })
    expect(new Date(after.entries[0]!.inviteSentAt as Date).toISOString()).toBe(
      sentAt.toISOString(),
    )
  })

  it('lets an admin action patch, and refuses kit columns, unknown fields and bad values', async () => {
    const errors: string[] = []
    const attempt = async (fn: () => Promise<void>) => {
      try {
        await fn()
      } catch (error) {
        errors.push((error as Error).message)
      }
    }
    const h = await withAdmin(
      serverOnly({
        actions: [
          {
            id: 'resend',
            label: 'Resend',
            handler: async (_entry, ctx) => {
              await attempt(() => ctx.patch({ status: 'completed' }))
              await attempt(() => ctx.patch({ nope: 1 }))
              await attempt(() => ctx.patch({ inviteSentAt: 'not a date' }))
              await ctx.patch({ lastError: 'smtp down' })
            },
          },
        ],
      }),
    )
    await h.auth.api.waitlistJoin({ body: { email: 'a@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })

    const { results } = await h.auth.api.waitlistRunAction({
      headers: h.adminHeaders,
      body: { actionId: 'resend', ids: [entries[0]!.id] },
    })

    expect(results).toEqual([{ id: entries[0]!.id, ok: true }])
    expect(errors).toHaveLength(3)
    expect(errors[0]).toMatch(/"status" is not a declared additional field/)
    expect(errors[1]).toMatch(/"nope" is not a declared additional field/)
    expect(errors[2]).toMatch(/invalid value for "inviteSentAt"/)
    const after = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(after.entries[0]).toMatchObject({ status: 'pending', lastError: 'smtp down' })
  })
})

describe('hook outcomes and retry', () => {
  /** A hook that fails until `failing` is set to false, recording each call's event. */
  const flaky = () => {
    const state = { failing: true, events: [] as unknown[] }
    const hook = vi.fn(async (_payload: unknown, ctx: { event?: unknown }) => {
      state.events.push(ctx.event)
      if (state.failing) throw new Error('provider down\n    at send (mail.ts:1:1)')
    })
    return { state, hook }
  }

  const joinOne = async (h: Awaited<ReturnType<typeof withAdmin>>, email = 'a@example.com') => {
    await h.auth.api.waitlistJoin({ body: { email } })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    return entries.find((entry) => entry.email === email)!
  }

  it('keeps the transition when a hook fails, records the outcome and reports it', async () => {
    const { hook } = flaky()
    const h = await withAdmin(waitlist({ hooks: { onApprove: hook } }))
    const a = await joinOne(h, 'a@example.com')
    const b = await joinOne(h, 'b@example.com')

    const single = await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: a.id } })
    const bulk = await h.auth.api.waitlistBulkApprove({
      headers: h.adminHeaders,
      body: { ids: [b.id] },
    })

    expect(single.hookError).toBe('provider down at send (mail.ts:1:1)')
    expect(single.entry).toMatchObject({
      status: 'approved',
      lastHookName: 'onApprove',
      lastHookStatus: 'failed',
      lastHookError: 'provider down at send (mail.ts:1:1)',
      lastHookAttempts: 1,
    })
    expect(bulk.hookFailures).toEqual([{ id: b.id, hook: 'onApprove', error: expect.any(String) }])
    expect(bulk.updated[0]).toMatchObject({ status: 'approved', lastHookStatus: 'failed' })
  })

  it('records a successful hook, and leaves the state empty when no hook is registered', async () => {
    const h = await withAdmin(waitlist({ hooks: { onApprove: vi.fn() } }))
    const a = await joinOne(h)
    expect(a).toMatchObject({ lastHookName: null, lastHookStatus: null, lastHookAttempts: 0 })

    const { entry } = await h.auth.api.waitlistApprove({
      headers: h.adminHeaders,
      body: { id: a.id },
    })

    expect(entry).toMatchObject({
      lastHookName: 'onApprove',
      lastHookStatus: 'ok',
      lastHookError: null,
    })
  })

  it('filters the list by the latest hook outcome', async () => {
    const onApprove = vi.fn(async ({ entry }: { entry: { email: string } }) => {
      if (entry.email === 'bad@example.com') throw new Error('nope')
    })
    const h = await withAdmin(waitlist({ hooks: { onApprove } }))
    const good = await joinOne(h, 'good@example.com')
    const bad = await joinOne(h, 'bad@example.com')
    await joinOne(h, 'untouched@example.com')
    await h.auth.api.waitlistBulkApprove({
      headers: h.adminHeaders,
      body: { ids: [good.id, bad.id] },
    })

    const failed = await h.auth.api.waitlistList({
      headers: h.adminHeaders,
      query: { hookStatus: 'failed' },
    })
    const ok = await h.auth.api.waitlistList({
      headers: h.adminHeaders,
      query: { hookStatus: 'ok' },
    })

    expect(failed.entries.map((entry) => entry.email)).toEqual(['bad@example.com'])
    expect(ok.entries.map((entry) => entry.email)).toEqual(['good@example.com'])
  })

  it('retries with the same event id, without moving the status', async () => {
    const { state, hook } = flaky()
    const h = await withAdmin(waitlist({ hooks: { onApprove: hook } }))
    const a = await joinOne(h)
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: a.id } })

    state.failing = false
    const retry = await h.auth.api.waitlistRetryHook({
      headers: h.adminHeaders,
      body: { ids: [a.id] },
    })

    expect(retry.results).toEqual([{ id: a.id, hook: 'onApprove', ok: true }])
    const [first, second] = state.events as { id: string; attempt: number; isRetry: boolean }[]
    expect(first).toMatchObject({ hook: 'onApprove', attempt: 1, isRetry: false })
    expect(first!.id).toMatch(new RegExp(`^waitlist:${a.id}:onApprove:\\d+$`))
    expect(second).toEqual({ ...first, attempt: 2, isRetry: true })
    const { entries } = await h.auth.api.waitlistList({ headers: h.adminHeaders, query: {} })
    expect(entries[0]).toMatchObject({
      status: 'approved',
      lastHookStatus: 'ok',
      lastHookError: null,
      lastHookAttempts: 2,
    })
  })

  it('refuses entries with no failed hook and unknown ids', async () => {
    const onApprove = vi.fn()
    const h = await withAdmin(waitlist({ hooks: { onApprove } }))
    const ok = await joinOne(h, 'ok@example.com')
    const fresh = await joinOne(h, 'fresh@example.com')
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: ok.id } })

    const retry = await h.auth.api.waitlistRetryHook({
      headers: h.adminHeaders,
      body: { ids: [ok.id, fresh.id, 'missing'] },
    })

    expect(retry.results).toEqual([
      { id: ok.id, ok: false, error: 'No failed hook to retry' },
      { id: fresh.id, ok: false, error: 'No failed hook to retry' },
      { id: 'missing', ok: false, error: 'Entry not found' },
    ])
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('lets a multi-step hook skip the step it already finished, using ctx.patch', async () => {
    const sent: string[] = []
    let failSecondStep = true
    const h = await withAdmin(
      waitlist({
        additionalFields: { inviteSentAt: { type: 'date', input: false } },
        hooks: {
          onApprove: async ({ entry }, ctx) => {
            if (!entry.inviteSentAt) {
              sent.push(`invite:${ctx.event!.id}`)
              await ctx.patch({ inviteSentAt: new Date() })
            }
            if (failSecondStep) throw new Error('CRM down')
            sent.push('crm')
          },
        },
      }),
    )
    const a = await joinOne(h)
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: a.id } })

    failSecondStep = false
    await h.auth.api.waitlistRetryHook({ headers: h.adminHeaders, body: { ids: [a.id] } })

    expect(sent).toHaveLength(2)
    expect(sent[0]).toMatch(/^invite:waitlist:/)
    expect(sent[1]).toBe('crm')
  })

  it('re-mints a valid status token when onJoin is retried', async () => {
    const tokens: string[] = []
    let failing = true
    const h = await withAdmin(
      waitlist({
        hooks: {
          onJoin: async ({ statusToken }) => {
            tokens.push(statusToken)
            if (failing) throw new Error('mail down')
          },
        },
      }),
    )
    const a = await joinOne(h)
    expect(a.lastHookStatus).toBe('failed')

    failing = false
    const retry = await h.auth.api.waitlistRetryHook({
      headers: h.adminHeaders,
      body: { ids: [a.id] },
    })

    expect(retry.results[0]).toMatchObject({ hook: 'onJoin', ok: true })
    expect(tokens).toHaveLength(2)
    expect(await h.auth.api.waitlistStatus({ query: { token: tokens[1]! } })).toMatchObject({
      status: 'pending',
    })
  })

  it('resolves the linked user when onComplete is retried', async () => {
    const users: unknown[] = []
    let failing = true
    const h = await withAdmin(
      waitlist({
        hooks: {
          onComplete: async ({ user }) => {
            users.push(user)
            if (failing) throw new Error('welcome mail down')
          },
        },
      }),
    )
    const a = await joinOne(h, 'ada@example.com')
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: a.id } })
    await h.signUp('ada@example.com', 'Ada')
    await h.verifyEmail('ada@example.com')

    failing = false
    const retry = await h.auth.api.waitlistRetryHook({
      headers: h.adminHeaders,
      body: { ids: [a.id] },
    })

    expect(retry.results[0]).toMatchObject({ hook: 'onComplete', ok: true })
    expect(users).toHaveLength(2)
    expect(users[1]).toMatchObject({ email: 'ada@example.com' })
  })

  it('runs the hook once when two operators retry at the same moment', async () => {
    const { state, hook } = flaky()
    const h = await withAdmin(waitlist({ hooks: { onApprove: hook } }))
    const a = await joinOne(h)
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: a.id } })

    state.failing = false
    const results = await Promise.all(
      Array.from({ length: 3 }, () =>
        h.auth.api.waitlistRetryHook({ headers: h.adminHeaders, body: { ids: [a.id] } }),
      ),
    )

    expect(results.flatMap((r) => r.results).filter((r) => r.ok)).toHaveLength(1)
    expect(hook).toHaveBeenCalledTimes(2)
  })

  it('refuses a second retry that starts while the first one is still running its hook', async () => {
    let release = () => {}
    let failing = true
    const onApprove = vi.fn(async () => {
      if (failing) throw new Error('down')
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    const h = await withAdmin(waitlist({ hooks: { onApprove } }))
    const a = await joinOne(h)
    await h.auth.api.waitlistApprove({ headers: h.adminHeaders, body: { id: a.id } })

    failing = false
    const first = h.auth.api.waitlistRetryHook({ headers: h.adminHeaders, body: { ids: [a.id] } })
    await vi.waitFor(() => expect(onApprove).toHaveBeenCalledTimes(2))
    const second = await h.auth.api.waitlistRetryHook({
      headers: h.adminHeaders,
      body: { ids: [a.id] },
    })
    release()

    expect(second.results).toEqual([{ id: a.id, ok: false, error: 'Another retry is running' }])
    expect((await first).results).toEqual([{ id: a.id, hook: 'onApprove', ok: true }])
    expect(onApprove).toHaveBeenCalledTimes(2)
  })

  it('keeps the retry endpoint admin-only', async () => {
    const h = await withAdmin(waitlist())
    const stranger = await h.sessionFor('someone@example.com')

    expect(
      await statusOf(h.auth.api.waitlistRetryHook({ headers: stranger, body: { ids: ['x'] } })),
    ).toBe(403)
  })
})

describe('batch size', () => {
  it('refuses a maxBatchSize outside 1..500 at construction', () => {
    for (const value of [0, -1, 1.5, 501, Number.NaN]) {
      expect(() => waitlist({ maxBatchSize: value }), String(value)).toThrow(/maxBatchSize/)
    }
    expect(() => waitlist({ maxBatchSize: 1 })).not.toThrow()
    expect(() => waitlist({ maxBatchSize: 500 })).not.toThrow()
  })

  it('caps every bulk endpoint at 100 ids by default and says so in /config', async () => {
    const h = await withAdmin(waitlist())
    expect((await h.auth.api.waitlistConfig({ headers: h.adminHeaders })).maxBatchSize).toBe(100)
    const ids = Array.from({ length: 101 }, (_, i) => `id-${i}`)
    const call = h.auth.api.waitlistBulkApprove({ headers: h.adminHeaders, body: { ids } })
    expect(await statusOf(call)).toBe(400)
    const atLimit = h.auth.api.waitlistBulkApprove({
      headers: h.adminHeaders,
      body: { ids: ids.slice(0, 100) },
    })
    expect(await statusOf(atLimit)).toBe(200)
  })

  it('applies a configured maxBatchSize to bulk decisions, run-action and retry-hook', async () => {
    const h = await withAdmin(
      waitlist({
        maxBatchSize: 2,
        actions: [{ id: 'tag', label: 'Tag', bulk: true, handler: () => {} }],
      }),
    )
    expect((await h.auth.api.waitlistConfig({ headers: h.adminHeaders })).maxBatchSize).toBe(2)
    const over = { ids: ['a', 'b', 'c'] }
    const headers = h.adminHeaders
    const bulkCalls = {
      bulkApprove: () => h.auth.api.waitlistBulkApprove({ headers, body: over }),
      bulkReject: () => h.auth.api.waitlistBulkReject({ headers, body: over }),
      runAction: () =>
        h.auth.api.waitlistRunAction({ headers, body: { actionId: 'tag', ...over } }),
      retryHook: () => h.auth.api.waitlistRetryHook({ headers, body: over }),
    }
    for (const [name, call] of Object.entries(bulkCalls))
      expect(await statusOf(call()), name).toBe(400)

    await h.auth.api.waitlistJoin({ body: { email: 'a@example.com' } })
    await h.auth.api.waitlistJoin({ body: { email: 'b@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers, query: {} })
    const result = await h.auth.api.waitlistBulkApprove({
      headers,
      body: { ids: entries.map((e) => e.id) },
    })
    expect(result.updated).toHaveLength(2)
  })
})

describe('referrals', () => {
  /** A referral-enabled harness that remembers each entry's status token. */
  async function withReferrals(
    options: NonNullable<Parameters<typeof waitlist>[0]> = {},
    authOptions?: Parameters<typeof createHarness>[1],
  ) {
    const tokens: Record<string, string> = {}
    const h = await withAdmin(
      waitlist({
        referrals: true,
        hooks: { onJoin: ({ entry, statusToken }) => void (tokens[entry.email] = statusToken) },
        ...options,
      }),
      authOptions,
    )
    const join = (email: string, referral?: unknown) =>
      h.post('/waitlist/join', { email, ...(referral === undefined ? {} : { referral }) })
    const status = (email: string) =>
      h.auth.api.waitlistStatus({ query: { token: tokens[email]! } })
    const referralOf = async (email: string) => (await status(email)).referral!
    const codeOf = async (email: string) => (await referralOf(email)).code
    const list = (query: Record<string, unknown> = {}) =>
      h.auth.api.waitlistList({ headers: h.adminHeaders, query })
    const row = (email: string) =>
      h.sqlite.prepare('SELECT * FROM waitlistEntry WHERE email = ?').get(email) as Record<
        string,
        unknown
      >
    return { ...h, join, status, referralOf, codeOf, list, row }
  }

  it('moves a referrer up once the referred person verifies, without moving positions', async () => {
    const h = await withReferrals()
    await h.join('cyd@example.com')
    await h.join('ada@example.com')
    expect((await h.status('ada@example.com')).referral).toMatchObject({
      verifiedReferrals: 0,
      rank: 2,
    })

    await h.join('bob@example.com', await h.codeOf('ada@example.com'))
    expect((await h.referralOf('ada@example.com')).verifiedReferrals).toBe(0)
    await h.sessionFor('bob@example.com')
    // An account is not enough: the email has to be proven.
    expect((await h.referralOf('ada@example.com')).verifiedReferrals).toBe(0)
    await h.verifyEmail('bob@example.com')

    expect(await h.status('ada@example.com')).toMatchObject({
      position: 2,
      referral: { verifiedReferrals: 1, rank: 1 },
    })
    expect(await h.status('cyd@example.com')).toMatchObject({
      position: 1,
      referral: { verifiedReferrals: 0, rank: 2 },
    })
    // Bob is still pending: the credit needs no approval.
    expect(await h.status('bob@example.com')).toMatchObject({ status: 'pending' })

    // The default order is the queue's, not the ranking's.
    const queue = await h.list()
    expect(queue.entries.map((entry) => entry.email)).toEqual([
      'cyd@example.com',
      'ada@example.com',
      'bob@example.com',
    ])
    const ranked = await h.list({ sortBy: 'rank' })
    expect(
      ranked.entries.map((entry) => [entry.email, entry.referralRank, entry.position]),
    ).toEqual([
      ['ada@example.com', 1, 2],
      ['cyd@example.com', 2, 1],
      ['bob@example.com', 3, 3],
    ])
  })

  it('ignores repeat, self, unknown, malformed and bot referrals with the same answer', async () => {
    const h = await withReferrals()
    await h.join('ada@example.com')
    await h.join('eve@example.com')
    await h.join('bob@example.com')
    const ada = await h.codeOf('ada@example.com')
    const eve = await h.codeOf('eve@example.com')

    const attempts = [
      // Someone already on the list cannot be claimed by a later join.
      await h.join('bob@example.com', ada),
      // Self-referral: the same email again, with its own code.
      await h.join('ADA@example.com', ada),
      await h.join('unknown@example.com', 'AAAAAAAAAAAAAAAA'),
      await h.join('long@example.com', 'x'.repeat(5000)),
      await h.join('number@example.com', 42),
      await h.join('object@example.com', { $ne: null }),
      await h.post('/waitlist/join', {
        email: 'bot@example.com',
        referral: ada,
        website: 'spam',
      }),
      await h.join('first@example.com', ada),
      // The first join decides; a second one with another code changes nothing.
      await h.join('first@example.com', eve),
    ]
    for (const response of attempts) {
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true })
    }

    expect(h.row('bot@example.com')).toBeUndefined()
    for (const email of [
      'bob@example.com',
      'ada@example.com',
      'unknown@example.com',
      'long@example.com',
      'number@example.com',
      'object@example.com',
    ]) {
      expect(h.row(email).referrerId, email).toBeNull()
    }
    expect(h.row('first@example.com').referrerId).toBe(h.row('ada@example.com').id)
  })

  it('refuses the credit when the account already owns the referring entry', async () => {
    const h = await withReferrals()
    await h.join('ada@example.com')
    await h.verifiedSessionFor('ada@example.com')
    await h.join('ada.other@example.com', await h.codeOf('ada@example.com'))

    const context = await h.auth.$context
    const user = await context.internalAdapter.findUserByEmail('ada@example.com')
    await context.internalAdapter.updateUser(user!.user.id, {
      email: 'ada.other@example.com',
      emailVerified: true,
    })

    expect(h.row('ada@example.com').referralCount).toBe(0)
    expect(h.row('ada.other@example.com').referralCreditedAt).toBeNull()
  })

  it('counts every credit once under concurrent and repeated verified links', async () => {
    const h = await withReferrals()
    await h.join('ada@example.com')
    const code = await h.codeOf('ada@example.com')
    const friends = Array.from({ length: 6 }, (_, i) => `friend${i}@example.com`)
    for (const email of friends) {
      await h.join(email, code)
      await h.sessionFor(email)
    }

    await Promise.all(friends.map((email) => h.verifyEmail(email)))
    expect(h.row('ada@example.com').referralCount).toBe(6)

    // Account updates run the trigger again.
    await Promise.all([...friends, ...friends].map((email) => h.verifyEmail(email)))
    expect((await h.referralOf('ada@example.com')).verifiedReferrals).toBe(6)
  })

  it('recounts from the credits after a failed or lost write', async () => {
    const h = await withReferrals()
    await h.join('ada@example.com')
    await h.join('bob@example.com', await h.codeOf('ada@example.com'))
    await h.sessionFor('bob@example.com')
    h.sqlite.exec(
      `CREATE TRIGGER no_credit BEFORE UPDATE OF referralCreditedAt ON waitlistEntry
       BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    )
    await h.verifyEmail('bob@example.com')
    // The link itself still happened.
    expect(h.row('bob@example.com').userId).toEqual(expect.any(String))
    expect(h.row('ada@example.com').referralCount).toBe(0)

    h.sqlite.exec('DROP TRIGGER no_credit')
    await h.verifyEmail('bob@example.com')
    expect(h.row('ada@example.com').referralCount).toBe(1)

    h.sqlite.exec('UPDATE waitlistEntry SET referralCount = 0')
    expect((await h.referralOf('ada@example.com')).verifiedReferrals).toBe(1)
  })

  it('never credits an unverified account, also with requireVerifiedEmail off', async () => {
    const h = await withReferrals({ requireVerifiedEmail: false })
    await h.join('ada@example.com')
    await h.join('bob@example.com', await h.codeOf('ada@example.com'))
    await h.sessionFor('bob@example.com')
    expect(h.row('bob@example.com').userId).toEqual(expect.any(String))
    expect(h.row('ada@example.com').referralCount).toBe(0)
    await h.verifyEmail('bob@example.com')
    expect(h.row('ada@example.com').referralCount).toBe(1)
  })

  it('shares a rank between ties and ranks only pending entries', async () => {
    const h = await withReferrals()
    for (const name of ['a', 'b', 'c', 'd']) await h.join(`${name}@example.com`)
    // Concurrent joins can leave two entries with one position.
    h.sqlite.exec(`UPDATE waitlistEntry SET position = 2 WHERE email = 'c@example.com'`)
    const rankOf = async (email: string) => (await h.referralOf(email)).rank

    expect(await rankOf('a@example.com')).toBe(1)
    expect(await rankOf('b@example.com')).toBe(2)
    expect(await rankOf('c@example.com')).toBe(2)
    expect(await rankOf('d@example.com')).toBe(4)

    await h.auth.api.waitlistApprove({
      headers: h.adminHeaders,
      body: { id: h.row('a@example.com').id as string },
    })
    expect(await rankOf('a@example.com')).toBeNull()
    expect(await rankOf('b@example.com')).toBe(1)
    expect((await h.list({ sortBy: 'rank' })).total).toBe(3)
  })

  it('pages the ranking across credit levels and keeps ranks under a search', async () => {
    const h = await withReferrals()
    for (let i = 1; i <= 7; i++) await h.join(`p${i}@example.com`)
    h.sqlite.exec(`UPDATE waitlistEntry SET referralCount = 5 WHERE email = 'p6@example.com'`)
    h.sqlite.exec(
      `UPDATE waitlistEntry SET referralCount = 2 WHERE email IN ('p3@example.com', 'p7@example.com')`,
    )
    const order = ['p6', 'p3', 'p7', 'p1', 'p2', 'p4', 'p5']
    for (const size of [1, 2, 3, 10]) {
      const seen: string[] = []
      for (let offset = 0; offset < order.length; offset += size) {
        const page = await h.list({ sortBy: 'rank', limit: size, offset })
        expect(page.total).toBe(7)
        seen.push(...page.entries.map((entry) => entry.email.split('@')[0]!))
      }
      expect(seen, `page size ${size}`).toEqual(order)
    }
    expect((await h.list({ sortBy: 'rank', offset: 7 })).entries).toEqual([])
    const found = await h.list({ sortBy: 'rank', search: 'p4@' })
    expect(found.entries.map((entry) => entry.referralRank)).toEqual([6])
  })

  it('keeps tied ranks at every page boundary, without counting once per row', async () => {
    const h = await withReferrals()
    for (let i = 1; i <= 7; i++) await h.join(`p${i}@example.com`)
    h.sqlite.exec(`UPDATE waitlistEntry SET referralCount = 5 WHERE email = 'p6@example.com'`)
    h.sqlite.exec(
      `UPDATE waitlistEntry SET referralCount = 2 WHERE email IN ('p3@example.com', 'p7@example.com')`,
    )
    // p1, p2 and p4 tie: same credits, same position.
    h.sqlite.exec(
      `UPDATE waitlistEntry SET position = 1 WHERE email IN ('p2@example.com', 'p4@example.com')`,
    )
    const ranksOf = async (query: Record<string, unknown>) =>
      (await h.list({ sortBy: 'rank', ...query })).entries.map((entry) => entry.referralRank)
    const ranks = [1, 2, 3, 4, 4, 4, 7]
    for (const size of [1, 2, 3, 4, 5, 10]) {
      const paged: unknown[] = []
      const searched: unknown[] = []
      for (let offset = 0; offset < ranks.length; offset += size) {
        paged.push(...(await ranksOf({ limit: size, offset })))
        // A filter that matches everyone must not change any rank.
        searched.push(...(await ranksOf({ limit: size, offset, search: '@' })))
      }
      expect(paged, `page size ${size}`).toEqual(ranks)
      expect(searched, `page size ${size}, searched`).toEqual(ranks)
    }

    const count = vi.spyOn((await h.auth.$context).adapter, 'count')
    await ranksOf({})
    // The total, then one size and one "more credits" count for each of the three levels.
    expect(count).toHaveBeenCalledTimes(7)
  })

  it('refuses to rank a status other than pending', async () => {
    const h = await withReferrals()
    await h.join('ada@example.com')
    for (const status of ['approved', 'rejected', 'completed']) {
      expect(await statusOf(h.list({ sortBy: 'rank', status })), status).toBe(400)
    }
    expect((await h.list({ sortBy: 'rank', status: 'pending' })).total).toBe(1)
  })

  it('ranks rows without a count as zero, and backfills them off the status path', async () => {
    const h = await withReferrals()
    for (const name of ['a', 'b', 'c', 'd']) await h.join(`${name}@example.com`)
    h.sqlite.exec(
      `UPDATE waitlistEntry SET referralCount = NULL WHERE email IN ('a@example.com', 'c@example.com')`,
    )
    h.sqlite.exec(`UPDATE waitlistEntry SET referralCount = 1 WHERE email = 'd@example.com'`)
    const updates = vi.spyOn((await h.auth.$context).adapter, 'updateMany')
    const tableWide = () =>
      updates.mock.calls.filter(([call]) => !call.where.some((filter) => filter.field === 'id'))

    expect((await h.referralOf('b@example.com')).rank).toBe(3)
    expect((await h.referralOf('c@example.com')).rank).toBe(4)
    expect(tableWide()).toEqual([])

    const first = await h.list({ sortBy: 'rank' })
    expect(first.entries.map((entry) => entry.email[0])).toEqual(['d', 'a', 'b', 'c'])
    await h.list({ sortBy: 'rank' })
    expect(tableWide()).toHaveLength(1)
  })

  it('shows the code only to its owner', async () => {
    const h = await withReferrals()
    const joined = await h.join('ada@example.com')
    const code = await h.codeOf('ada@example.com')
    expect(code).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(await joined.text()).not.toContain(code)

    const listed = await h.list()
    const ranked = await h.list({ sortBy: 'rank' })
    const approved = await h.auth.api.waitlistBulkApprove({
      headers: h.adminHeaders,
      body: { ids: [listed.entries[0]!.id] },
    })
    for (const response of [listed, ranked, approved]) {
      expect(JSON.stringify(response)).not.toContain(code)
    }
    expect(await statusOf(h.list({ sortBy: 'referralCode' }))).toBe(400)
    expect((await h.auth.api.waitlistConfig({ headers: h.adminHeaders })).referrals).toBe(true)

    expect(await statusOf(h.auth.api.waitlistStatus({ query: { token: 'forged' } }))).toBe(400)
    expect(await statusOf(h.auth.api.waitlistStatus({ query: {} }))).toBe(401)
    const unverified = await h.sessionFor('ada@example.com')
    expect(await statusOf(h.auth.api.waitlistStatus({ headers: unverified, query: {} }))).toBe(403)
    const stranger = await h.verifiedSessionFor('stranger@example.com')
    expect(await statusOf(h.auth.api.waitlistStatus({ headers: stranger, query: {} }))).toBe(404)
  })

  it('adds the columns to a list that has rows, and gives old rows a code and a zero', async () => {
    const tokens: string[] = []
    const hooks = {
      onJoin: ({ statusToken }: { statusToken: string }) => void tokens.push(statusToken),
    }
    const before = await createHarness(waitlist({ hooks }))
    await before.post('/waitlist/join', { email: 'old@example.com' })
    await before.post('/waitlist/join', { email: 'older@example.com' })

    const after = await createHarness(waitlist({ referrals: true, hooks }), {
      database: before.sqlite,
    })
    const rows = () =>
      before.sqlite.prepare('SELECT * FROM waitlistEntry ORDER BY position').all() as Record<
        string,
        unknown
      >[]
    expect(rows().map((row) => [row.referralCount, row.referralCode])).toEqual([
      [0, null],
      [0, null],
    ])
    // A store without column defaults (Convex) leaves the count empty.
    before.sqlite.exec('UPDATE waitlistEntry SET referralCount = NULL')

    const both = await Promise.all(
      [0, 0].map(() => after.auth.api.waitlistStatus({ query: { token: tokens[1]! } })),
    )
    expect(both[0]!.referral).toEqual(both[1]!.referral)
    expect(both[0]).toMatchObject({ position: 2, referral: { verifiedReferrals: 0, rank: 2 } })
    // Only the caller's own row is written; the other one still reads as zero.
    expect(rows().map((row) => row.referralCount)).toEqual([null, 0])
  })

  it('changes nothing when off', async () => {
    const tokens: string[] = []
    const h = await withAdmin(
      waitlist({ hooks: { onJoin: ({ statusToken }) => void tokens.push(statusToken) } }),
    )
    await h.post('/waitlist/join', { email: 'ada@example.com', referral: 'AAAAAAAAAAAAAAAA' })

    const columns = h.sqlite.prepare('PRAGMA table_info(waitlistEntry)').all() as { name: string }[]
    expect(columns.filter((column) => column.name.startsWith('referr'))).toEqual([])
    const status = await h.auth.api.waitlistStatus({ query: { token: tokens[0]! } })
    expect(Object.keys(status).sort()).toEqual(['email', 'position', 'status'])
    const config = await h.auth.api.waitlistConfig({ headers: h.adminHeaders })
    expect(config).not.toHaveProperty('referrals')
    expect(
      await statusOf(
        h.auth.api.waitlistList({ headers: h.adminHeaders, query: { sortBy: 'rank' } }),
      ),
    ).toBe(400)
  })

  it('reserves the referral field names only when on', () => {
    const additionalFields = { referral: { type: 'string' as const } }
    expect(() => waitlist({ additionalFields })).not.toThrow()
    expect(() => waitlist({ referrals: true, additionalFields })).toThrow(/referral/)
    expect(() => waitlist({ referrals: true, honeypotField: 'referralCode' })).toThrow(/collides/)
  })
})
