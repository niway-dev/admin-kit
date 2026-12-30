import { describe, expect, it, vi } from 'vitest'
import { composeIdentity } from '../identity'
import type { IdentityPort } from '../ports'
import { tokenIdentity, type TokenIdentityOptions } from './token'

const OPS = 'ops-token-0123456789abcdef0123456789'
const READER = 'read-token-0123456789abcdef012345678'

const identity = (options: Partial<TokenIdentityOptions<Request>> = {}) =>
  tokenIdentity<Request>({
    tokens: [
      { name: 'ops-agent', token: OPS },
      { name: 'reporter', token: READER, readOnly: true },
    ],
    request: (request) => request,
    ...options,
  })

const request = (headers: Record<string, string> = {}, method = 'GET') =>
  new Request('http://kit.test/api/admin-kit/waitlist/list', { method, headers })

const bearer = (token: string, method = 'GET') =>
  request({ authorization: `Bearer ${token}` }, method)

describe('tokenIdentity', () => {
  it('returns the named admin user for a valid bearer token', async () => {
    expect(await identity().getUser(bearer(OPS, 'POST'))).toEqual({
      id: 'token:ops-agent',
      email: 'ops-agent@token.admin-kit',
      name: 'ops-agent',
      role: 'admin',
      emailVerified: true,
      machine: true,
    })
    expect(await identity().getUser(request({ authorization: `bearer ${OPS}` }))).toMatchObject({
      name: 'ops-agent',
    })
  })

  it('uses the configured role', async () => {
    expect(await identity({ role: 'support' }).getUser(bearer(OPS))).toMatchObject({
      role: 'support',
    })
  })

  it.each([
    ['no header', {}],
    ['a wrong token', { authorization: `Bearer ${OPS}x` }],
    ['a truncated token', { authorization: `Bearer ${OPS.slice(0, -1)}` }],
    ['an empty bearer', { authorization: 'Bearer' }],
    ['another scheme', { authorization: `Basic ${OPS}` }],
    ['the token without a scheme', { authorization: OPS }],
    ['the scheme glued to the token', { authorization: `Bearer${OPS}` }],
  ])('answers null for %s', async (_, headers) => {
    expect(await identity().getUser(request(headers))).toBeNull()
  })

  it('never reads the token from the query string', async () => {
    const url = `http://kit.test/api/admin-kit/waitlist/list?token=${OPS}`
    expect(await identity({ cookieName: 'token' }).getUser(new Request(url))).toBeNull()
  })

  it('answers null when the context has no request', async () => {
    expect(await identity({ request: () => null }).getUser(bearer(OPS))).toBeNull()
  })

  it('lets a read-only token read and not write', async () => {
    const provider = identity()
    for (const method of ['GET', 'HEAD']) {
      expect(await provider.getUser(bearer(READER, method))).toMatchObject({
        id: 'token:reporter',
      })
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(await provider.getUser(bearer(READER, method))).toBeNull()
    }
  })

  it('reads the cookie only when cookieName is set', async () => {
    const cookie = request({ cookie: `theme=dark; kit_token=${OPS}` })
    expect(await identity().getUser(cookie)).toBeNull()
    expect(await identity({ cookieName: 'kit_token' }).getUser(cookie)).toMatchObject({
      name: 'ops-agent',
    })
    expect(await identity({ cookieName: 'other' }).getUser(cookie)).toBeNull()
  })

  it('applies read-only to a cookie token too', async () => {
    const provider = identity({ cookieName: 'kit_token' })
    expect(await provider.getUser(request({ cookie: `kit_token=${READER}` }, 'POST'))).toBeNull()
  })

  it('prefers the bearer token over the cookie', async () => {
    const provider = identity({ cookieName: 'kit_token' })
    const wrong = request({ authorization: 'Bearer nope', cookie: `kit_token=${OPS}` })
    expect(await provider.getUser(wrong)).toBeNull()
  })

  it.each([
    ['an empty list', [], /at least one token/],
    ['an empty token', [{ name: 'a', token: '' }], /at least 32 characters/],
    ['a short token', [{ name: 'a', token: 'x'.repeat(31) }], /at least 32 characters/],
    [
      'a duplicate name',
      [
        { name: 'a', token: OPS },
        { name: 'a', token: READER },
      ],
      /two tokens named "a"/,
    ],
    [
      'a duplicate token',
      [
        { name: 'a', token: OPS },
        { name: 'b', token: OPS },
      ],
      /repeats another entry's token/,
    ],
  ])('refuses to start with %s', (_, tokens, message) => {
    expect(() => identity({ tokens })).toThrow(message)
  })

  it.each([
    ['an empty name', { name: '', token: OPS }, /entry 0 needs a non-empty name/],
    ['a blank name', { name: ' \t', token: OPS }, /entry 0 needs a non-empty name/],
    ['a missing name', { token: OPS }, /entry 0 needs a non-empty name/],
    ['a name that is not a string', { name: 7, token: OPS }, /entry 0 needs a non-empty name/],
    ['a missing token', { name: 'a' }, /tokenIdentity token "a" must be a string/],
    ['a token that is not a string', { name: 'a', token: 7 }, /token "a" must be a string/],
    ['a trailing newline', { name: 'a', token: `${OPS}\n` }, /leading or trailing whitespace/],
    ['a leading space', { name: 'a', token: ` ${OPS}` }, /leading or trailing whitespace/],
    ['only spaces', { name: 'a', token: ' '.repeat(32) }, /leading or trailing whitespace/],
  ])('refuses to start with %s', (_, entry, message) => {
    const start = () => identity({ tokens: [entry as { name: string; token: string }] })
    expect(start).toThrow(message)
    expect(start).toThrow(/^admin-kit: tokenIdentity /)
    expect(start).toThrow(expect.objectContaining({ message: expect.not.stringContaining(OPS) }))
  })

  it('hashes the configured tokens once, not on every request', async () => {
    const digest = vi.spyOn(crypto.subtle, 'digest')
    const provider = identity()
    expect(digest).not.toHaveBeenCalled()
    await provider.getUser(bearer(OPS))
    await provider.getUser(bearer(READER))
    // Two configured tokens, then one presented token per request.
    expect(digest).toHaveBeenCalledTimes(4)
    digest.mockRestore()
  })

  it('never puts a token in a startup error', () => {
    const short = 'secret-but-too-short'
    expect(() => identity({ tokens: [{ name: 'a', token: short }] })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(short) }),
    )
    expect(() =>
      identity({
        tokens: [
          { name: 'a', token: OPS },
          { name: 'b', token: OPS },
        ],
      }),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining(OPS) }))
  })

  it('accepts a token of exactly 32 characters', () => {
    expect(() => identity({ tokens: [{ name: 'a', token: 'x'.repeat(32) }] })).not.toThrow()
  })

  it('composes in front of another identity', async () => {
    const person: IdentityPort<Request> = {
      id: 'session',
      getUser: async () => ({ id: 'u1', email: 'ada@example.com' }),
    }
    const composed = composeIdentity([identity(), person])
    expect(await composed.getUser(bearer(OPS))).toMatchObject({ id: 'token:ops-agent' })
    expect(await composed.getUser(request())).toMatchObject({ id: 'u1' })
    expect(await composed.getUser(bearer('not-a-known-token'))).toMatchObject({ id: 'u1' })
  })
})
