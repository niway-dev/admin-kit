import { describe, expect, it, vi } from 'vitest'
import type { HostUser } from '../host'
import { composeIdentity } from '../identity'
import type { IdentityPort } from '../ports'
import { cloudflareAccessIdentity } from './cloudflare-access'

const TEAM = 'https://example.cloudflareaccess.com'
const AUD = 'aud-tag-1'
const NOW = 1_800_000_000_000

const encoder = new TextEncoder()

function base64Url(bytes: Uint8Array | string) {
  const data = typeof bytes === 'string' ? encoder.encode(bytes) : bytes
  let binary = ''
  for (const byte of data) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function keyPair(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { kid, privateKey: pair.privateKey, jwk: { kid, kty: 'RSA', n: jwk.n, e: jwk.e } }
}

type Key = Awaited<ReturnType<typeof keyPair>>

async function sign(
  key: Key,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
) {
  const head = base64Url(JSON.stringify({ alg: 'RS256', kid: key.kid, typ: 'JWT', ...header }))
  const body = base64Url(JSON.stringify(claims))
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key.privateKey,
    encoder.encode(`${head}.${body}`),
  )
  return `${head}.${body}.${base64Url(new Uint8Array(signature))}`
}

const validClaims = () => ({
  iss: TEAM,
  aud: [AUD],
  sub: 'access-user-1',
  email: 'ops@example.com',
  iat: NOW / 1000 - 10,
  exp: NOW / 1000 + 3600,
  groups: ['operators'],
})

function certs(...keys: Key[]) {
  return vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ keys: keys.map((k) => k.jwk) }), { status: 200 }),
  )
}

function withHeader(token: string, name = 'cf-access-jwt-assertion') {
  return new Request('https://app.test/api/auth/waitlist/list', { headers: { [name]: token } })
}

async function setup(overrides: Partial<Parameters<typeof cloudflareAccessIdentity>[0]> = {}) {
  const key = await keyPair('k1')
  const fetch = certs(key)
  const logger = { warn: vi.fn() }
  let clock = NOW
  const identity = cloudflareAccessIdentity<Request>({
    teamDomain: `${TEAM}/`,
    aud: AUD,
    fetch,
    logger,
    now: () => clock,
    ...overrides,
  })
  return {
    key,
    fetch,
    logger,
    identity,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

describe('cloudflareAccessIdentity', () => {
  it('turns a valid header token into a verified user, with mapUser applied', async () => {
    const { key, fetch, identity } = await setup({
      mapUser: (claims) => ({ name: 'Ops', role: (claims.groups as string[]).join(',') }),
    })
    const user = await identity.getUser(withHeader(await sign(key, validClaims())))
    expect(user).toMatchObject({
      id: 'access-user-1',
      email: 'ops@example.com',
      emailVerified: true,
      name: 'Ops',
      role: 'operators',
    })
    expect(user?.claims).toMatchObject({ groups: ['operators'] })
    expect(fetch.mock.calls[0]![0]).toBe(`${TEAM}/cdn-cgi/access/certs`)
  })

  it('reads the CF_Authorization cookie when the header is absent', async () => {
    const { key, identity } = await setup()
    const token = await sign(key, validClaims())
    const user = await identity.getUser(
      withHeader(`theme=dark; CF_Authorization=${token}`, 'cookie'),
    )
    expect(user?.email).toBe('ops@example.com')
  })

  it('understands a Better Auth endpoint context', async () => {
    const key = await keyPair('k1')
    const identity = cloudflareAccessIdentity<{ headers: Headers }>({
      teamDomain: TEAM,
      aud: AUD,
      fetch: certs(key),
      now: () => NOW,
    })
    const headers = new Headers({ 'cf-access-jwt-assertion': await sign(key, validClaims()) })
    expect((await identity.getUser({ headers }))?.id).toBe('access-user-1')
  })

  it('fails closed on a wrong aud, iss, an expired or future token, or a missing email or sub', async () => {
    const { key, identity, logger } = await setup()
    const bad = [
      { ...validClaims(), aud: ['other'] },
      { ...validClaims(), iss: 'https://evil.cloudflareaccess.com' },
      { ...validClaims(), exp: NOW / 1000 - 61 },
      { ...validClaims(), nbf: NOW / 1000 + 120 },
      { ...validClaims(), email: '' },
      { ...validClaims(), sub: undefined },
    ]
    for (const claims of bad) {
      expect(await identity.getUser(withHeader(await sign(key, claims)))).toBeNull()
    }
    expect(logger.warn.mock.calls.map(([message]) => message)).toEqual([
      'admin-kit: refused a Cloudflare Access token: wrong audience',
      'admin-kit: refused a Cloudflare Access token: wrong issuer',
      'admin-kit: refused a Cloudflare Access token: expired',
      'admin-kit: refused a Cloudflare Access token: not valid yet',
      'admin-kit: refused a Cloudflare Access token: no email',
      'admin-kit: refused a Cloudflare Access token: no subject',
    ])
  })

  it('accepts a token inside the clock skew', async () => {
    const { key, identity } = await setup()
    const claims = { ...validClaims(), exp: NOW / 1000 - 30 }
    expect(await identity.getUser(withHeader(await sign(key, claims)))).not.toBeNull()
  })

  it('refuses a tampered signature, alg none, HS256 and garbage', async () => {
    const { key, identity, logger } = await setup()
    const token = await sign(key, validClaims())
    const [head, , sig] = token.split('.')
    const forged = `${head}.${base64Url(JSON.stringify({ ...validClaims(), email: 'boss@example.com' }))}.${sig}`
    const none = `${base64Url(JSON.stringify({ alg: 'none', kid: 'k1' }))}.${base64Url(JSON.stringify(validClaims()))}.`
    const hs256 = await sign(key, validClaims(), { alg: 'HS256' })
    for (const bad of [forged, none, hs256, 'not-a-jwt', 'a.b.c']) {
      expect(await identity.getUser(withHeader(bad))).toBeNull()
    }
    for (const [message] of logger.warn.mock.calls) {
      expect(message).not.toContain(token)
    }
  })

  it('never trusts the plain email header', async () => {
    const { identity, fetch } = await setup()
    const spoofed = withHeader('ceo@example.com', 'cf-access-authenticated-user-email')
    expect(await identity.getUser(spoofed)).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('caches the keys and refetches once for an unknown kid after a rotation', async () => {
    const { key, fetch, identity, advance } = await setup()
    await identity.getUser(withHeader(await sign(key, validClaims())))
    await identity.getUser(withHeader(await sign(key, validClaims())))
    expect(fetch).toHaveBeenCalledTimes(1)

    const rotated = await keyPair('k2')
    fetch.mockImplementation(
      async () => new Response(JSON.stringify({ keys: [key.jwk, rotated.jwk] }), { status: 200 }),
    )
    // Within the refetch cooldown an unknown kid does not hit the team domain.
    expect(await identity.getUser(withHeader(await sign(rotated, validClaims())))).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)

    advance(31_000)
    expect((await identity.getUser(withHeader(await sign(rotated, validClaims()))))?.id).toBe(
      'access-user-1',
    )
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps verifying with cached keys for an hour while reloads fail, then fails closed', async () => {
    const { key, fetch, identity, advance, logger } = await setup({ jwksCacheTtlMs: 1000 })
    const token = await sign(key, validClaims())
    await identity.getUser(withHeader(token))
    advance(1001)
    fetch.mockImplementation(async () => new Response('down', { status: 503 }))
    expect(await identity.getUser(withHeader(token))).not.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(logger.warn.mock.calls[0]![0]).toBe(
      'admin-kit: could not load the Cloudflare Access signing keys: Error: signing keys answered 503',
    )
    advance(60 * 60_000)
    expect(await identity.getUser(withHeader(token))).toBeNull()
  })

  it('waits out a cooldown after a failed key load instead of fetching on every request', async () => {
    const { key, fetch, identity, advance } = await setup({ jwksCacheTtlMs: 1000 })
    fetch.mockImplementation(async () => new Response('down', { status: 503 }))
    const token = await sign(key, validClaims())
    expect(await identity.getUser(withHeader(token))).toBeNull()
    expect(await identity.getUser(withHeader(token))).toBeNull()
    expect(
      await identity.getUser(withHeader(await sign({ ...key, kid: 'made-up' }, validClaims()))),
    ).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)

    advance(30_000)
    fetch.mockImplementation(certs(key))
    expect(await identity.getUser(withHeader(token))).not.toBeNull()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('shares one key fetch between concurrent first requests', async () => {
    const { key, fetch, identity } = await setup()
    const token = await sign(key, validClaims())
    const users = await Promise.all([1, 2, 3].map(() => identity.getUser(withHeader(token))))
    expect(users.every((user) => user?.id === 'access-user-1')).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('refuses a token from the future and one signed by another key under a known kid', async () => {
    const { key, identity, logger } = await setup()
    const future = { ...validClaims(), iat: NOW / 1000 + 120 }
    expect(await identity.getUser(withHeader(await sign(key, future)))).toBeNull()
    const impostor = { ...(await keyPair('k1')) }
    expect(await identity.getUser(withHeader(await sign(impostor, validClaims())))).toBeNull()
    expect(logger.warn.mock.calls.map(([m]) => m)).toEqual([
      'admin-kit: refused a Cloudflare Access token: issued in the future',
      'admin-kit: refused a Cloudflare Access token: bad signature',
    ])
  })

  it('accepts a plain-string aud and any of several configured tags', async () => {
    const { key, identity } = await setup({ aud: ['aud-tag-0', AUD] })
    const claims = { ...validClaims(), aud: AUD }
    expect(await identity.getUser(withHeader(await sign(key, claims)))).not.toBeNull()
  })

  it('prefers the header over the cookie and keeps = inside a cookie value', async () => {
    const { key, identity } = await setup()
    const good = await sign(key, validClaims())
    const request = new Request('https://app.test', {
      headers: { 'cf-access-jwt-assertion': good, cookie: 'CF_Authorization=garbage' },
    })
    expect(await identity.getUser(request)).not.toBeNull()
    const cookie = new Request('https://app.test', {
      headers: { cookie: `CF_Authorization=${good}==` },
    })
    // The trailing "==" stays part of the value, so the signature segment is malformed.
    expect(await identity.getUser(cookie)).toBeNull()
  })

  it('keeps the verified fields when mapUser returns more, and lets a throwing mapUser propagate', async () => {
    const { key, identity } = await setup({
      mapUser: () => ({ role: 'admin', id: 'evil', email: 'boss@example.com' }) as never,
    })
    const user = await identity.getUser(withHeader(await sign(key, validClaims())))
    expect(user).toMatchObject({ id: 'access-user-1', email: 'ops@example.com', role: 'admin' })

    const broken = await setup({
      mapUser: () => {
        throw new Error('host bug')
      },
    })
    await expect(
      broken.identity.getUser(withHeader(await sign(broken.key, validClaims()))),
    ).rejects.toThrow('host bug')
  })

  it('reads headers through the headers option', async () => {
    const key = await keyPair('k1')
    const token = await sign(key, validClaims())
    const identity = cloudflareAccessIdentity<{ raw: string }>({
      teamDomain: TEAM,
      aud: AUD,
      fetch: certs(key),
      now: () => NOW,
      headers: (ctx) => new Headers({ 'cf-access-jwt-assertion': ctx.raw }),
    })
    expect((await identity.getUser({ raw: token }))?.id).toBe('access-user-1')
  })

  it('needs an aud tag and an https team domain', () => {
    expect(() => cloudflareAccessIdentity({ teamDomain: TEAM, aud: [] })).toThrow(/aud/)
    expect(() =>
      cloudflareAccessIdentity({ teamDomain: 'http://example.cloudflareaccess.com', aud: AUD }),
    ).toThrow(/https/)
  })

  it('composes with the host identity so an operator behind Access needs no second login', async () => {
    const { key, identity } = await setup()
    const session: HostUser = { id: 'ba-1', email: 'user@example.com' }
    const host: IdentityPort<Request> = {
      id: 'better-auth',
      getUser: async (request) => (request.headers.get('cookie') === 'session=1' ? session : null),
    }
    const composed = composeIdentity([identity, host])
    const operator = await composed.getUser(withHeader(await sign(key, validClaims())))
    expect(operator?.id).toBe('access-user-1')
    const appUser = await composed.getUser(withHeader('session=1', 'cookie'))
    expect(appUser).toEqual(session)
    expect(await composed.getUser(new Request('https://app.test'))).toBeNull()
  })
})
