import type { HostUser, Logger } from '../host'
import type { IdentityPort } from '../ports'

/**
 * The verified claims of a Cloudflare Access application token. Only the
 * fields the adapter checks are typed; the rest are kept as they came.
 *
 * @experimental
 */
export type CloudflareAccessClaims = {
  iss: string
  aud: string | string[]
  sub: string
  email: string
  exp: number
  iat?: number
  nbf?: number
  [claim: string]: unknown
}

/** @experimental */
export type CloudflareAccessIdentityOptions<Ctx> = {
  /** The team domain, e.g. `https://example.cloudflareaccess.com`. It is the token's `iss`. */
  teamDomain: string
  /** The Application Audience (AUD) tag, or several. A token must carry one of them. */
  aud: string | readonly string[]
  /** How long fetched signing keys are kept, in milliseconds. Default: 5 minutes. */
  jwksCacheTtlMs?: number
  /** Allowed clock difference for `exp`, `nbf` and `iat`, in seconds. Default: 60. */
  clockSkewSeconds?: number
  /**
   * Adds `name`, `role` or `adminSince` from the verified claims. Other keys
   * are ignored. A throwing `mapUser` is a host bug and propagates.
   */
  mapUser?: (
    claims: CloudflareAccessClaims,
  ) => Partial<Pick<HostUser, 'name' | 'role' | 'adminSince'>>
  /**
   * The request headers of a context. The default understands a `Request`,
   * an object with `headers` (a Better Auth endpoint context) or `request`.
   */
  headers?: (ctx: Ctx) => Headers | null | undefined
  /** Told why a token was refused; the token itself is never logged. */
  logger?: Pick<Logger, 'warn'>
  /** Any fetch-compatible function, for the signing keys. Defaults to the global `fetch`. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  /** The clock, in milliseconds. For tests. */
  now?: () => number
}

/** A rejected token never reaches the caller; these are the reasons logged. */
class Refused extends Error {}

/**
 * The keys are fetched at most this often after an attempt (successful or not)
 * for an unknown `kid`, and after a failed attempt, so made-up `kid`s or a
 * failing team domain cannot turn every request into a fetch.
 */
const MIN_REFETCH_MS = 30_000
/** How long past their TTL cached keys still verify while every reload fails. */
const STALE_MAX_MS = 60 * 60_000

/**
 * An identity provider for a host behind Cloudflare Access. It reads the
 * application token from the `Cf-Access-Jwt-Assertion` header, else the
 * `CF_Authorization` cookie, and verifies it with Web Crypto against the
 * team's published keys. It never trusts `Cf-Access-Authenticated-User-Email`,
 * which anyone who reaches the origin directly can set.
 *
 * Any failure returns `null`, so the route answers 401. The user is
 * authenticated, not an admin: grant admin with an access policy (for
 * example `policies.emailDomains`) or with `mapUser`. Compose it with the
 * host's own identity so operators behind Access need no second login:
 *
 *   composeIdentity([cloudflareAccessIdentity({ teamDomain, aud }), betterAuthIdentity()])
 *
 * @experimental
 */
export function cloudflareAccessIdentity<Ctx>(
  options: CloudflareAccessIdentityOptions<Ctx>,
): IdentityPort<Ctx> {
  const issuer = normalizeTeamDomain(options.teamDomain)
  const audiences = typeof options.aud === 'string' ? [options.aud] : [...options.aud]
  if (audiences.length === 0 || audiences.some((aud) => !aud)) {
    throw new Error('admin-kit: cloudflareAccessIdentity needs at least one aud tag')
  }
  const ttl = options.jwksCacheTtlMs ?? 5 * 60_000
  const skew = options.clockSkewSeconds ?? 60
  const now = options.now ?? Date.now
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init))
  const headersOf = options.headers ?? defaultHeaders

  let keys = new Map<string, CryptoKey>()
  let fetchedAt = Number.NEGATIVE_INFINITY
  let attemptedAt = Number.NEGATIVE_INFINITY
  let lastFailed = false
  let inFlight: Promise<void> | null = null

  function refresh() {
    if (!inFlight) {
      attemptedAt = now()
      inFlight = loadKeys(doFetch, issuer)
        .then(
          (loaded) => {
            keys = loaded
            fetchedAt = now()
            lastFailed = false
          },
          (error: unknown) => {
            lastFailed = true
            throw error
          },
        )
        .finally(() => {
          inFlight = null
        })
    }
    return inFlight
  }

  const coolingDown = () => now() - attemptedAt < MIN_REFETCH_MS

  /** Loads the keys; a failure is logged and leaves the cached keys in place. */
  async function tryRefresh(): Promise<boolean> {
    try {
      await refresh()
      return true
    } catch (error) {
      options.logger?.warn(
        `admin-kit: could not load the Cloudflare Access signing keys: ${describe(error)}`,
      )
      return false
    }
  }

  async function keyFor(kid: string): Promise<CryptoKey> {
    if (now() - fetchedAt > ttl) {
      // A failed load is not retried on every request: wait out the cooldown.
      const usable = !(lastFailed && coolingDown()) && (await tryRefresh())
      // Until a load succeeds, keys up to STALE_MAX_MS past their TTL still verify,
      // so one failed fetch does not lock every operator out.
      if (!usable && now() - fetchedAt > ttl + STALE_MAX_MS) {
        throw new Refused('signing keys unavailable')
      }
    }
    let key = keys.get(kid)
    if (!key && !coolingDown()) {
      // A key the cache does not know: Access may have rotated its keys.
      await tryRefresh()
      key = keys.get(kid)
    }
    if (!key) throw new Refused('unknown signing key')
    return key
  }

  async function verify(token: string): Promise<CloudflareAccessClaims> {
    const parts = token.split('.')
    if (parts.length !== 3) throw new Refused('not a JWT')
    const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string]
    const header = decodeJson(rawHeader) as { alg?: unknown; kid?: unknown }
    if (header.alg !== 'RS256') throw new Refused('algorithm is not RS256')
    if (typeof header.kid !== 'string' || !header.kid) throw new Refused('no kid')

    const key = await keyFor(header.kid)
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      base64UrlBytes(rawSignature),
      new TextEncoder().encode(`${rawHeader}.${rawPayload}`),
    )
    if (!valid) throw new Refused('bad signature')

    const claims = decodeJson(rawPayload) as Partial<CloudflareAccessClaims>
    const seconds = now() / 1000
    if (claims.iss !== issuer) throw new Refused('wrong issuer')
    const tokenAud = typeof claims.aud === 'string' ? [claims.aud] : claims.aud
    if (!Array.isArray(tokenAud) || !tokenAud.some((aud) => audiences.includes(aud))) {
      throw new Refused('wrong audience')
    }
    if (typeof claims.exp !== 'number' || seconds > claims.exp + skew) {
      throw new Refused('expired')
    }
    if (typeof claims.nbf === 'number' && seconds < claims.nbf - skew) {
      throw new Refused('not valid yet')
    }
    if (typeof claims.iat === 'number' && seconds < claims.iat - skew) {
      throw new Refused('issued in the future')
    }
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Refused('no subject')
    if (typeof claims.email !== 'string' || !claims.email) throw new Refused('no email')
    return claims as CloudflareAccessClaims
  }

  return {
    id: 'cloudflare-access',
    async getUser(ctx) {
      const headers = headersOf(ctx)
      const token = headers ? tokenFrom(headers) : null
      if (!token) return null
      let claims: CloudflareAccessClaims
      try {
        claims = await verify(token)
      } catch (error) {
        const reason = error instanceof Refused ? error.message : describe(error)
        options.logger?.warn(`admin-kit: refused a Cloudflare Access token: ${reason}`)
        return null
      }
      // Only these three may come from mapUser; the verified fields always win.
      const mapped = options.mapUser?.(claims) ?? {}
      return {
        ...('name' in mapped ? { name: mapped.name } : {}),
        ...('role' in mapped ? { role: mapped.role } : {}),
        ...('adminSince' in mapped ? { adminSince: mapped.adminSince } : {}),
        id: claims.sub,
        email: claims.email,
        emailVerified: true,
        claims,
      }
    },
  }
}

function describe(error: unknown) {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return 'unknown error'
}

function normalizeTeamDomain(teamDomain: string) {
  const trimmed = teamDomain.trim().replace(/\/+$/, '')
  const withScheme = /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`
  if (!withScheme.startsWith('https://')) {
    throw new Error('admin-kit: cloudflareAccessIdentity needs an https team domain')
  }
  return withScheme
}

function defaultHeaders(ctx: unknown): Headers | null {
  if (ctx instanceof Request) return ctx.headers
  if (ctx && typeof ctx === 'object') {
    const { headers, request } = ctx as { headers?: unknown; request?: unknown }
    if (headers instanceof Headers) return headers
    if (request instanceof Request) return request.headers
  }
  return null
}

function tokenFrom(headers: Headers): string | null {
  const assertion = headers.get('cf-access-jwt-assertion')
  if (assertion) return assertion
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=')
    if (name === 'CF_Authorization' && value.length > 0) return value.join('=')
  }
  return null
}

type Jwk = { kid?: unknown; kty?: unknown; n?: unknown; e?: unknown }

async function loadKeys(
  doFetch: (url: string, init?: RequestInit) => Promise<Response>,
  issuer: string,
): Promise<Map<string, CryptoKey>> {
  const response = await doFetch(`${issuer}/cdn-cgi/access/certs`, {
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Refused(`signing keys answered ${response.status}`)
  const body = (await response.json()) as { keys?: Jwk[] } | null
  const loaded = new Map<string, CryptoKey>()
  for (const jwk of body?.keys ?? []) {
    if (jwk.kty !== 'RSA' || typeof jwk.kid !== 'string') continue
    if (typeof jwk.n !== 'string' || typeof jwk.e !== 'string') continue
    loaded.set(
      jwk.kid,
      await crypto.subtle.importKey(
        'jwk',
        { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      ),
    )
  }
  return loaded
}

function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Refused('malformed segment')
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function decodeJson(segment: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(base64UrlBytes(segment)))
  } catch (error) {
    if (error instanceof Refused) throw error
    throw new Refused('malformed segment')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Refused('malformed segment')
  }
  return parsed as Record<string, unknown>
}
