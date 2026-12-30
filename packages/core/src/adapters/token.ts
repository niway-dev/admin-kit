/**
 * Named bearer tokens for machines: the operator CLI, AI agents and scripts
 * call the admin API without a browser session. Each token is its own admin
 * user, so the audit shows which one acted. The tokens come from the host's
 * environment; nothing is stored or logged. Web Crypto only, so it runs on
 * Node, Bun and edge runtimes. Compose it with the identity people sign in
 * with: `composeIdentity([tokenIdentity(...), betterAuthIdentity])`.
 *
 * @experimental
 */

import { timingSafeEqualBytes } from '../bytes'
import type { HostUser } from '../host'
import type { IdentityPort } from '../ports'

/** @experimental */
export type IdentityToken = {
  /** Who holds it, for example `ops-agent`. Shows up as the acting user. */
  name: string
  /** At least 32 random characters. */
  token: string
  /** Only `GET` and `HEAD` requests are accepted. */
  readOnly?: boolean
}

/** @experimental */
export type TokenIdentityOptions<Ctx> = {
  tokens: readonly IdentityToken[]
  /** The request of a context. On the Hono transport: `(ctx) => ctx.request`. */
  request: (ctx: Ctx) => Request | null | undefined
  /**
   * Also accept the token from this cookie when there is no bearer token. A
   * cookie travels on its own, so set it only for a panel you serve yourself.
   */
  cookieName?: string
  /** The role of every token user. Default: `admin`. */
  role?: string
}

const MIN_TOKEN_LENGTH = 32

/**
 * An identity that recognises the given bearer tokens and answers null to
 * anything else, so `composeIdentity` moves on to the next provider.
 *
 * @experimental
 */
export function tokenIdentity<Ctx>(options: TokenIdentityOptions<Ctx>): IdentityPort<Ctx> {
  const tokens = options.tokens.map((entry) => ({ ...entry }))
  assertValidTokens(tokens)
  const role = options.role ?? 'admin'

  return {
    id: 'token',
    async getUser(ctx): Promise<HostUser | null> {
      const request = options.request(ctx)
      if (!request) return null
      const presented = tokenFrom(request.headers, options.cookieName)
      if (!presented) return null
      const actual = await sha256(presented)
      for (const { name, token, readOnly } of tokens) {
        if (!timingSafeEqualBytes(actual, await sha256(token))) continue
        if (readOnly && request.method !== 'GET' && request.method !== 'HEAD') return null
        return {
          id: `token:${name}`,
          email: `${name}@token.admin-kit`,
          name,
          role,
          emailVerified: true,
        }
      }
      return null
    },
  }
}

/** Fails at startup, so an unset variable never becomes an accepted token. */
function assertValidTokens(tokens: readonly IdentityToken[]) {
  if (tokens.length === 0) {
    throw new Error('admin-kit: tokenIdentity needs at least one token')
  }
  const names = new Set<string>()
  const values = new Set<string>()
  for (const { name, token } of tokens) {
    if (token.length < MIN_TOKEN_LENGTH) {
      throw new Error(
        `admin-kit: tokenIdentity token "${name}" must be at least ${MIN_TOKEN_LENGTH} characters`,
      )
    }
    if (names.has(name)) {
      throw new Error(`admin-kit: tokenIdentity has two tokens named "${name}"`)
    }
    if (values.has(token)) {
      throw new Error(`admin-kit: tokenIdentity token "${name}" repeats another entry's token`)
    }
    names.add(name)
    values.add(token)
  }
}

/** The bearer token; without one, the cookie's value when the host named a cookie. */
function tokenFrom(headers: Headers, cookieName: string | undefined): string | null {
  const authorization = headers.get('authorization') ?? ''
  if (/^bearer(\s|$)/i.test(authorization)) return authorization.slice('bearer'.length).trim()
  if (!cookieName) return null
  for (const pair of (headers.get('cookie') ?? '').split(';')) {
    const equals = pair.indexOf('=')
    if (equals === -1) continue
    if (pair.slice(0, equals).trim() === cookieName) return pair.slice(equals + 1).trim()
  }
  return null
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}
