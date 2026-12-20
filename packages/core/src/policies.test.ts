import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import type { HostUser } from './host'
import { evaluateAccess, policies, type Policy } from './policies'

const user = (patch: Partial<HostUser> = {}): HostUser => ({
  id: 'u1',
  email: 'ada@niway.dev',
  ...patch,
})
const logger = () => ({ error: vi.fn(), warn: vi.fn() })
const run = (policy: Policy, u: HostUser, request: Request | null = null) =>
  policy.check({ user: u, ctx: {}, request })
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

describe('adminSince', () => {
  const policy = policies.adminSince()
  it('has the id used by the panel strings', () => expect(policy.id).toBe('admin-since'))
  it('grants a timestamp in the past, denies null, undefined and the future', async () => {
    expect(await run(policy, user({ adminSince: new Date('2026-01-01') }))).toBe(true)
    expect(await run(policy, user({ adminSince: null }))).toBe(false)
    expect(await run(policy, user())).toBe(false)
    expect(await run(policy, user({ adminSince: new Date(Date.now() + 86_400_000) }))).toBe(false)
  })
})

describe('role', () => {
  it('defaults to admin and reads a comma-separated list', async () => {
    const policy = policies.role()
    expect(policy.id).toBe('role')
    expect(await run(policy, user({ role: 'user, admin' }))).toBe(true)
    expect(await run(policy, user({ role: 'user' }))).toBe(false)
    expect(await run(policy, user({ role: null }))).toBe(false)
  })
  it('takes custom roles', async () => {
    expect(await run(policies.role(['owner']), user({ role: 'owner' }))).toBe(true)
  })
})

describe('users', () => {
  it('matches trimmed ids only', async () => {
    const policy = policies.users([' u1 ', 'u2', ''])
    expect(policy.id).toBe('users')
    expect(await run(policy, user({ id: 'u1' }))).toBe(true)
    expect(await run(policy, user({ id: 'u3' }))).toBe(false)
  })
  it('never matches an empty id and throws on an empty list', async () => {
    expect(await run(policies.users(['a']), user({ id: '' }))).toBe(false)
    expect(() => policies.users(['', '  '])).toThrow(/at least one/)
    expect(() => policies.users([])).toThrow()
  })
})

describe('emailDomains', () => {
  const policy = policies.emailDomains(['Niway.dev', ' @uni.edu '])
  it('matches the exact domain case-insensitively', async () => {
    expect(policy.id).toBe('email-domains')
    expect(await run(policy, user({ emailVerified: true, email: 'Ada@NIWAY.dev' }))).toBe(true)
    expect(await run(policy, user({ emailVerified: true, email: 'a@uni.edu' }))).toBe(true)
  })
  it('does not match subdomains, suffix tricks or a missing @', async () => {
    expect(await run(policy, user({ emailVerified: true, email: 'a@mail.niway.dev' }))).toBe(false)
    expect(await run(policy, user({ emailVerified: true, email: 'a@evilniway.dev' }))).toBe(false)
    expect(await run(policy, user({ emailVerified: true, email: 'a@niway.dev.evil.com' }))).toBe(
      false,
    )
    expect(await run(policy, user({ emailVerified: true, email: 'niway.dev' }))).toBe(false)
  })
  it('grants a verified email in the domain', async () => {
    expect(await run(policy, user({ email: 'ada@niway.dev', emailVerified: true }))).toBe(true)
  })
  it('denies an unverified email in the domain', async () => {
    expect(await run(policy, user({ email: 'ada@niway.dev', emailVerified: false }))).toBe(false)
  })
  it('denies when emailVerified is missing', async () => {
    expect(await run(policy, user({ email: 'ada@niway.dev' }))).toBe(false)
  })
  it('throws on an empty list', () => expect(() => policies.emailDomains([' '])).toThrow())
})

describe('ipAllowlist', () => {
  const request = (headers: Record<string, string>) =>
    new Request('https://app.test/x', { headers })
  const make = (peer: string | null) =>
    policies.ipAllowlist(['203.0.113.0/24', '2001:db8::/32'], {
      trustedProxies: ['10.0.0.0/8'],
      ipResolver: () => peer,
    })

  it('requires trusted proxies and a resolver at construction', () => {
    expect(() =>
      policies.ipAllowlist(['1.2.3.4/32'], { trustedProxies: [], ipResolver: () => null }),
    ).toThrow(/trustedProxies/)
    expect(() =>
      policies.ipAllowlist(['1.2.3.4/32'], { trustedProxies: ['10.0.0.1'] } as never),
    ).toThrow(/ipResolver/)
    expect(() =>
      policies.ipAllowlist([], { trustedProxies: ['10.0.0.1'], ipResolver: () => null }),
    ).toThrow()
    expect(() =>
      policies.ipAllowlist(['nope'], { trustedProxies: ['10.0.0.1'], ipResolver: () => null }),
    ).toThrow(/CIDR/)
  })
  it('uses the direct peer when it is not a trusted proxy and ignores the header', async () => {
    expect(make('203.0.113.9').id).toBe('ip-allowlist')
    expect(await run(make('203.0.113.9'), user(), request({}))).toBe(true)
    expect(await run(make('198.51.100.1'), user(), request({}))).toBe(false)
    // an outsider forging the header must not get in
    expect(
      await run(make('198.51.100.1'), user(), request({ 'x-forwarded-for': '203.0.113.9' })),
    ).toBe(false)
  })
  it('walks x-forwarded-for from the right through trusted hops', async () => {
    const forwarded = request({ 'x-forwarded-for': '203.0.113.9, 10.1.1.1' })
    expect(await run(make('10.0.0.5'), user(), forwarded)).toBe(true)
    // the forged leftmost entry is behind an untrusted hop: rightmost untrusted wins
    const forged = request({ 'x-forwarded-for': '203.0.113.9, 198.51.100.7, 10.1.1.1' })
    expect(await run(make('10.0.0.5'), user(), forged)).toBe(false)
  })
  it('denies when the peer or header is missing, or a trusted peer sends no header', async () => {
    expect(await run(make(null), user(), request({}))).toBe(false)
    expect(await run(make('10.0.0.5'), user(), request({}))).toBe(false)
    expect(await run(make('10.0.0.5'), user(), null)).toBe(false)
    expect(await run(make('10.0.0.5'), user(), request({ 'x-forwarded-for': 'garbage' }))).toBe(
      false,
    )
  })
  it('matches IPv6 and mapped IPv4', async () => {
    expect(await run(make('2001:db8:1::5'), user(), request({}))).toBe(true)
    expect(await run(make('2001:db9::1'), user(), request({}))).toBe(false)
    expect(await run(make('::ffff:203.0.113.9'), user(), request({}))).toBe(true)
  })
  it('honors prefix lengths', async () => {
    const policy = policies.ipAllowlist(['192.168.1.128/25', '10.9.9.9'], {
      trustedProxies: ['127.0.0.1'],
      ipResolver: (r) => r?.headers.get('x-peer') ?? null,
    })
    expect(await run(policy, user(), request({ 'x-peer': '192.168.1.200' }))).toBe(true)
    expect(await run(policy, user(), request({ 'x-peer': '192.168.1.100' }))).toBe(false)
    expect(await run(policy, user(), request({ 'x-peer': '10.9.9.9' }))).toBe(true)
  })
})

describe('urlToken', () => {
  const token = 's3cret-token'
  const header = policies.urlToken({ header: 'x-admin-token', hash: sha(token) })
  const query = policies.urlToken({ query: 'token', hash: sha(token).toUpperCase() })

  it('grants a matching header or query token', async () => {
    expect(header.id).toBe('url-token')
    expect(
      await run(
        header,
        user(),
        new Request('https://a.test', { headers: { 'x-admin-token': token } }),
      ),
    ).toBe(true)
    expect(await run(query, user(), new Request(`https://a.test/?token=${token}`))).toBe(true)
  })
  it('denies wrong, empty, missing tokens and a missing request', async () => {
    expect(
      await run(
        header,
        user(),
        new Request('https://a.test', { headers: { 'x-admin-token': 'no' } }),
      ),
    ).toBe(false)
    expect(await run(query, user(), new Request('https://a.test/?token='))).toBe(false)
    expect(await run(query, user(), new Request('https://a.test/'))).toBe(false)
    expect(await run(header, user(), null)).toBe(false)
  })
  it('validates the configuration', () => {
    expect(() => policies.urlToken({ hash: sha(token) })).toThrow(/header or query/)
    expect(() => policies.urlToken({ header: 'x', hash: token })).toThrow(/SHA-256/)
  })
  it('static check: the source imports no node:crypto and uses no Buffer, so it runs in a Worker', () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'policies.ts'),
      'utf8',
    )
    expect(source).not.toMatch(/from ['"]node:crypto['"]|require\(['"]node:crypto|\bBuffer\./)
  })
  it('denies a token that differs in one character, and never logs the token', async () => {
    const nearMiss = token.slice(0, -1) + 'X'
    expect(
      await run(
        header,
        user(),
        new Request('https://a.test', { headers: { 'x-admin-token': nearMiss } }),
      ),
    ).toBe(false)

    const log = logger()
    const throwing = policies.custom('boom', () => {
      throw new Error('db down')
    })
    await evaluateAccess(
      { policies: [header, throwing], mode: 'all' },
      {
        user: user(),
        ctx: {},
        request: new Request('https://a.test', { headers: { 'x-admin-token': token } }),
      },
      log,
    )
    expect(JSON.stringify([log.error.mock.calls, log.warn.mock.calls])).not.toContain(token)
  })
})

describe('ipAllowlist with an edge header', () => {
  const policy = policies.ipAllowlist(['203.0.113.0/24'], { edgeHeader: 'CF-Connecting-IP' })
  const from = (headers: Record<string, string>) => new Request('https://app.test/x', { headers })

  it('grants or denies on the address the edge wrote', async () => {
    expect(policy.id).toBe('ip-allowlist')
    expect(await run(policy, user(), from({ 'cf-connecting-ip': '203.0.113.9' }))).toBe(true)
    expect(await run(policy, user(), from({ 'cf-connecting-ip': '198.51.100.1' }))).toBe(false)
  })
  it('denies a missing header, a list, garbage and a missing request', async () => {
    expect(await run(policy, user(), from({}))).toBe(false)
    expect(await run(policy, user(), from({ 'cf-connecting-ip': '203.0.113.9, 10.0.0.1' }))).toBe(
      false,
    )
    expect(await run(policy, user(), from({ 'cf-connecting-ip': 'nope' }))).toBe(false)
    expect(await run(policy, user(), null)).toBe(false)
  })
  it('ignores x-forwarded-for', async () => {
    expect(await run(policy, user(), from({ 'x-forwarded-for': '203.0.113.9' }))).toBe(false)
  })
  it('refuses a header clients can write, an empty name and an empty list', () => {
    expect(() => policies.ipAllowlist(['1.2.3.4'], { edgeHeader: 'X-Forwarded-For' })).toThrow(
      /clients can write it/,
    )
    expect(() => policies.ipAllowlist(['1.2.3.4'], { edgeHeader: 'forwarded' })).toThrow(
      /clients can write it/,
    )
    expect(() => policies.ipAllowlist(['1.2.3.4'], { edgeHeader: ' ' })).toThrow(/name a header/)
    expect(() => policies.ipAllowlist([], { edgeHeader: 'cf-connecting-ip' })).toThrow(/CIDR/)
  })
  it('refuses edgeHeader mixed with trustedProxies or ipResolver', () => {
    const mixed = { edgeHeader: 'cf-connecting-ip', trustedProxies: ['10.0.0.0/8'] }
    expect(() => policies.ipAllowlist(['1.2.3.4'], mixed)).toThrow(/not both/)
  })
})

describe('ssoGroup', () => {
  it('reads user.claims by default', async () => {
    const policy = policies.ssoGroup({ claim: 'groups', groups: ['admins'] })
    expect(policy.id).toBe('sso-group')
    expect(await run(policy, user({ claims: { groups: ['staff', 'admins'] } }))).toBe(true)
    expect(await run(policy, user({ claims: { groups: 'admins' } }))).toBe(true)
    expect(await run(policy, user({ claims: { groups: ['staff'] } }))).toBe(false)
    expect(await run(policy, user({ claims: { groups: 42 } }))).toBe(false)
    expect(await run(policy, user())).toBe(false)
  })
  it('reads getClaims(ctx) when given, which wins over user.claims', async () => {
    const policy = policies.ssoGroup({
      claim: 'groups',
      groups: ['admins'],
      getClaims: async (ctx) => (ctx as { claims: Record<string, unknown> }).claims,
    })
    const input = { user: user({ claims: { groups: ['admins'] } }), request: null }
    expect(await policy.check({ ...input, ctx: { claims: { groups: ['admins'] } } })).toBe(true)
    expect(await policy.check({ ...input, ctx: { claims: { groups: [] } } })).toBe(false)
    expect(await policy.check({ ...input, ctx: { claims: null } })).toBe(false)
  })
  it('throws on an empty group list', () =>
    expect(() => policies.ssoGroup({ claim: 'g', groups: [] })).toThrow())
})

describe('custom', () => {
  it('uses the given id and function', async () => {
    const policy = policies.custom('ops-hours', ({ user: u }) => u.id === 'u1')
    expect(policy.id).toBe('ops-hours')
    expect(await run(policy, user())).toBe(true)
  })
})

describe('evaluateAccess', () => {
  const yes = policies.custom('yes', () => true)
  const no = policies.custom('no', () => false)
  const no2 = policies.custom('no2', () => false)
  const boom = policies.custom('boom', () => {
    throw new Error('db down')
  })
  const input = { user: user(), ctx: {}, request: null }

  it('any: the first grant wins and later policies are not evaluated', async () => {
    const later = vi.fn(() => true)
    const result = await evaluateAccess(
      { policies: [no, yes, policies.custom('later', later)] },
      input,
      logger(),
    )
    expect(result).toEqual({ granted: true })
    expect(later).not.toHaveBeenCalled()
  })
  it('any: all deny gives the last policy id', async () => {
    expect(await evaluateAccess({ policies: [no, no2], mode: 'any' }, input, logger())).toEqual({
      granted: false,
      policy: 'no2',
    })
  })
  it('all: the first deny wins; all grant grants', async () => {
    const later = vi.fn(() => false)
    expect(
      await evaluateAccess(
        { policies: [yes, no, policies.custom('l', later)], mode: 'all' },
        input,
        logger(),
      ),
    ).toEqual({ granted: false, policy: 'no' })
    expect(later).not.toHaveBeenCalled()
    expect(await evaluateAccess({ policies: [yes, yes], mode: 'all' }, input, logger())).toEqual({
      granted: true,
    })
  })
  it('a throwing policy denies, logs at error level with its id, and cannot grant in any mode', async () => {
    const log = logger()
    expect(await evaluateAccess({ policies: [boom] }, input, log)).toEqual({
      granted: false,
      policy: 'boom',
    })
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(String(log.error.mock.calls[0]?.[0])).toContain('boom')
    // any: a throw is skipped like a denial, a later grant still wins
    expect(await evaluateAccess({ policies: [boom, yes] }, input, logger())).toEqual({
      granted: true,
    })
    // all: a throw denies
    expect(await evaluateAccess({ policies: [yes, boom], mode: 'all' }, input, logger())).toEqual({
      granted: false,
      policy: 'boom',
    })
  })
  it('treats an async rejection as a denial and an empty chain as a denial', async () => {
    const rejects = policies.custom('rej', async () => {
      throw new Error('x')
    })
    expect(await evaluateAccess({ policies: [rejects] }, input, logger())).toEqual({
      granted: false,
      policy: 'rej',
    })
    expect(await evaluateAccess({ policies: [], mode: 'all' }, input, logger())).toEqual({
      granted: false,
      policy: 'none',
    })
  })
})
