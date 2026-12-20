import { roleAdminCheck, type HostUser, type Logger } from './host'

/**
 * Access policies: the server-side chain that decides who may use the admin
 * endpoints. Each policy answers yes or no for one request; `evaluateAccess`
 * combines them and names the policy that denied.
 */

export type PolicyInput = {
  user: HostUser
  ctx: unknown
  request: Request | null
}

export type Policy = {
  /** Stable id: it reaches the 403 body and selects the panel's reason text. */
  id: string
  check(input: PolicyInput): boolean | Promise<boolean>
}

export type AccessConfig = {
  policies: readonly Policy[]
  /** `any` (default): one grant is enough. `all`: every policy must grant. */
  mode?: 'any' | 'all'
}

export type AccessResult = { granted: true } | { granted: false; policy: string }

/** Id reported when the chain is empty. An empty chain never grants, in either mode. */
export const EMPTY_CHAIN_POLICY = 'none'

export function isAccessConfig(value: unknown): value is AccessConfig {
  return typeof value === 'object' && value !== null && 'policies' in value
}

/** Throws at construction when the chain cannot decide anything. */
export function assertValidAccess(config: AccessConfig): void {
  if (!Array.isArray(config.policies) || config.policies.length === 0) {
    throw new Error('admin-kit: access.policies is empty; add policies.adminSince() or another one')
  }
  for (const policy of config.policies) {
    if (!policy || typeof policy.id !== 'string' || typeof policy.check !== 'function') {
      throw new Error('admin-kit: every access policy needs an id and a check function')
    }
  }
}

/**
 * Evaluates the chain. A policy that throws or rejects counts as a denial and
 * is logged at `error` level with its id (never with the input), so a crash can
 * never turn into an admin session.
 */
export async function evaluateAccess(
  config: AccessConfig,
  input: PolicyInput,
  logger: Logger,
): Promise<AccessResult> {
  const mode = config.mode ?? 'any'
  let last = EMPTY_CHAIN_POLICY
  for (const policy of config.policies) {
    last = policy.id
    let granted = false
    try {
      granted = (await policy.check(input)) === true
    } catch (error) {
      logger.error(`admin-kit: access policy "${policy.id}" threw; treating it as a denial`, error)
    }
    if (mode === 'any' && granted) return { granted: true }
    if (mode === 'all' && !granted) return { granted: false, policy: policy.id }
  }
  if (mode === 'all' && config.policies.length > 0) return { granted: true }
  return { granted: false, policy: last }
}

const clean = (values: readonly string[]) =>
  values.map((value) => value.trim()).filter((value) => value.length > 0)

// --- IP helpers -------------------------------------------------------------

type ParsedIp = { version: 4 | 6; value: bigint }

function parseV4(text: string): bigint | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  let value = 0n
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null
    value = (value << 8n) | BigInt(part)
  }
  return value
}

function parseV6(text: string): bigint | null {
  let input = text
  const zone = input.indexOf('%')
  if (zone >= 0) input = input.slice(0, zone)
  const embedded = input.lastIndexOf('.') >= 0
  if (embedded) {
    const cut = input.lastIndexOf(':')
    const v4 = parseV4(input.slice(cut + 1))
    if (v4 === null) return null
    input = `${input.slice(0, cut + 1)}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`
  }
  const halves = input.split('::')
  if (halves.length > 2) return null
  const groups = (part: string) => (part === '' ? [] : part.split(':'))
  const head = groups(halves[0] ?? '')
  const tail = halves.length === 2 ? groups(halves[1] ?? '') : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  let value = 0n
  for (const group of all) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null
    value = (value << 16n) | BigInt(`0x${group}`)
  }
  return value
}

/** Parses an IPv4 or IPv6 address. `::ffff:a.b.c.d` is normalized to IPv4. */
export function parseIp(text: string): ParsedIp | null {
  const trimmed = text.trim()
  if (trimmed.includes(':')) {
    const value = parseV6(trimmed)
    if (value === null) return null
    if (value >> 32n === 0xffffn) return { version: 4, value: value & 0xffffffffn }
    return { version: 6, value }
  }
  const value = parseV4(trimmed)
  return value === null ? null : { version: 4, value }
}

type Cidr = { version: 4 | 6; network: bigint; mask: bigint }

function parseCidr(text: string): Cidr | null {
  const [address, prefixText, extra] = text.trim().split('/')
  if (extra !== undefined || address === undefined) return null
  const ip = parseIp(address)
  if (!ip) return null
  const bits = ip.version === 4 ? 32 : 128
  // An IPv4-mapped IPv6 network keeps its IPv4 meaning; the prefix is then the IPv6 one.
  const mappedShift = address.includes(':') && ip.version === 4 ? 96 : 0
  let prefix = bits
  if (prefixText !== undefined) {
    if (!/^\d{1,3}$/.test(prefixText)) return null
    prefix = Number(prefixText) - mappedShift
    if (prefix < 0 || prefix > bits) return null
  }
  const mask =
    prefix === 0 ? 0n : ((1n << BigInt(bits)) - 1n) ^ ((1n << BigInt(bits - prefix)) - 1n)
  return { version: ip.version, network: ip.value & mask, mask }
}

const inCidr = (ip: ParsedIp, cidr: Cidr) =>
  ip.version === cidr.version && (ip.value & cidr.mask) === cidr.network

function toCidrs(label: string, list: readonly string[]): Cidr[] {
  return clean(list).map((entry) => {
    const cidr = parseCidr(entry)
    if (!cidr) throw new Error(`admin-kit: ${label} has an invalid IP or CIDR: "${entry}"`)
    return cidr
  })
}

// --- Built-in policies ------------------------------------------------------

export type IpAllowlistOptions =
  | {
      /**
       * Proxies whose `x-forwarded-for` the kit may believe (IPs or CIDRs). Required:
       * without it any client could forge the header and walk in.
       */
      trustedProxies: readonly string[]
      /**
       * Returns the address of the direct TCP peer. A `Request` does not carry it,
       * so the host supplies it (for example from the server runtime's connection
       * info). Required. Return `null` when unknown; the policy then denies.
       */
      ipResolver: (request: Request | null) => string | null | undefined
    }
  | {
      /**
       * A single-value header that the host's edge always overwrites with the
       * client address, such as `cf-connecting-ip` on Cloudflare Workers or
       * `x-real-ip` set by your own nginx. Only safe when clients cannot reach
       * the origin without passing that edge. `x-forwarded-for` is refused: a
       * client can write it.
       */
      edgeHeader: string
    }

export type UrlTokenOptions = {
  /** Header that carries the token. */
  header?: string
  /** Query parameter that carries the token. */
  query?: string
  /** SHA-256 of the token, hex. The token itself is never stored in the config. */
  hash: string
}

export type SsoGroupOptions = {
  /** Claim that lists the user's groups. */
  claim: string
  groups: readonly string[]
  /**
   * Where the claims come from. Default: `user.claims`, which the identity
   * adapter fills. Pass `getClaims` to read them from the request context
   * instead (it wins over `user.claims` when given).
   */
  getClaims?: (
    ctx: unknown,
    user: HostUser,
  ) =>
    | Record<string, unknown>
    | null
    | undefined
    | Promise<Record<string, unknown> | null | undefined>
}

export const policies = {
  /** Grants when `user.adminSince` is a timestamp that is not in the future. */
  adminSince(): Policy {
    return {
      id: 'admin-since',
      check: ({ user }) => {
        const since = user.adminSince
        return (
          since instanceof Date && !Number.isNaN(since.getTime()) && since.getTime() <= Date.now()
        )
      },
    }
  },

  /** Grants when the user's role list holds one of `roles` (default `['admin']`). */
  role(roles: readonly string[] = ['admin']): Policy {
    const check = roleAdminCheck(roles)
    return { id: 'role', check: ({ user, ctx }) => check({ user, ctx }) }
  },

  /** Grants the listed user ids. Entries are trimmed and empty ones dropped. */
  users(ids: readonly string[]): Policy {
    const allowed = new Set(clean(ids))
    if (allowed.size === 0) throw new Error('admin-kit: policies.users needs at least one user id')
    return { id: 'users', check: ({ user }) => user.id !== '' && allowed.has(user.id) }
  },

  /**
   * Grants emails whose domain (after the last `@`) equals a listed one. No
   * subdomain wildcard. The email must be verified (`emailVerified === true`):
   * with Better Auth's default, anyone can sign up with any address.
   */
  emailDomains(domains: readonly string[]): Policy {
    const allowed = new Set(clean(domains).map((domain) => domain.replace(/^@/, '').toLowerCase()))
    if (allowed.size === 0) {
      throw new Error('admin-kit: policies.emailDomains needs at least one domain')
    }
    return {
      id: 'email-domains',
      check: ({ user }) => {
        if (user.emailVerified !== true) return false
        const at = user.email.lastIndexOf('@')
        return (
          at > 0 &&
          allowed.has(
            user.email
              .slice(at + 1)
              .trim()
              .toLowerCase(),
          )
        )
      },
    }
  },

  /**
   * Grants requests from the listed IPs or CIDRs (IPv4 and IPv6).
   *
   * The client address is the direct peer, unless the peer is a trusted proxy:
   * then it is the rightmost `x-forwarded-for` entry that is not itself a
   * trusted proxy. A forged left part of the header is never reached.
   * Limit: the kit cannot see the TCP peer from a `Request`, so correctness
   * depends on the host's `ipResolver` and on listing every proxy hop.
   */
  ipAllowlist(cidrs: readonly string[], options: IpAllowlistOptions): Policy {
    if (options && 'edgeHeader' in options) {
      if ('trustedProxies' in options || 'ipResolver' in options) {
        throw new Error(
          'admin-kit: ipAllowlist takes either edgeHeader or trustedProxies/ipResolver, not both',
        )
      }
      return edgeHeaderAllowlist(cidrs, options.edgeHeader)
    }
    if (
      !options ||
      !Array.isArray(options.trustedProxies) ||
      clean(options.trustedProxies).length === 0
    ) {
      throw new Error('admin-kit: policies.ipAllowlist needs a non-empty trustedProxies list')
    }
    if (typeof options.ipResolver !== 'function') {
      throw new Error('admin-kit: policies.ipAllowlist needs an ipResolver(request) option')
    }
    const allowed = toCidrs('policies.ipAllowlist', cidrs)
    if (allowed.length === 0)
      throw new Error('admin-kit: policies.ipAllowlist needs at least one CIDR')
    const proxies = toCidrs('trustedProxies', options.trustedProxies)
    const isProxy = (ip: ParsedIp) => proxies.some((cidr) => inCidr(ip, cidr))

    return {
      id: 'ip-allowlist',
      check: ({ request }) => {
        const peerText = options.ipResolver(request)
        const peer = peerText ? parseIp(peerText) : null
        if (!peer) return false
        let client: ParsedIp | null = peer
        if (isProxy(peer)) {
          const header = request?.headers.get('x-forwarded-for')
          if (!header) return false
          client = null
          const hops = header.split(',')
          for (let index = hops.length - 1; index >= 0; index -= 1) {
            const hop = parseIp(hops[index] ?? '')
            if (!hop) return false
            if (!isProxy(hop)) {
              client = hop
              break
            }
          }
          if (!client) return false
        }
        const resolved = client
        return allowed.some((cidr) => inCidr(resolved, cidr))
      },
    }
  },

  /**
   * Grants a request that carries the secret token in a header or query
   * parameter. Only its SHA-256 is configured; both digests are compared in
   * constant time. The token is never passed to a logger. Note a token in a
   * URL can still leak through access logs on the way in: prefer a header.
   */
  urlToken(options: UrlTokenOptions): Policy {
    if (!options.header && !options.query) {
      throw new Error('admin-kit: policies.urlToken needs a header or query name')
    }
    if (!/^[0-9a-fA-F]{64}$/.test(options.hash)) {
      throw new Error('admin-kit: policies.urlToken hash must be a SHA-256 hex digest')
    }
    const expected = hexToBytes(options.hash)
    return {
      id: 'url-token',
      check: async ({ request }) => {
        if (!request) return false
        const token =
          (options.header ? request.headers.get(options.header) : null) ??
          (options.query ? new URL(request.url).searchParams.get(options.query) : null)
        if (!token) return false
        const actual = new Uint8Array(
          await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)),
        )
        return timingSafeEqualBytes(actual, expected)
      },
    }
  },

  /** Grants users whose `claim` (an array of strings, or one string) holds a listed group. */
  ssoGroup(options: SsoGroupOptions): Policy {
    const groups = new Set(clean(options.groups))
    if (groups.size === 0) throw new Error('admin-kit: policies.ssoGroup needs at least one group')
    return {
      id: 'sso-group',
      check: async ({ user, ctx }) => {
        const claims = options.getClaims ? await options.getClaims(ctx, user) : user.claims
        const value = claims?.[options.claim]
        const list = Array.isArray(value) ? value : [value]
        return list.some((group) => typeof group === 'string' && groups.has(group))
      },
    }
  },

  /** A host-defined rule with its own id. */
  custom(id: string, check: Policy['check']): Policy {
    return { id, check }
  },
}

/**
 * The Better Auth additional field behind `policies.adminSince()`. Spread it
 * into `user.additionalFields`; it moves into `adminKit()` once that exists.
 */
export function adminSinceField() {
  return { adminSince: { type: 'date', required: false, input: false } } as const
}

/**
 * Headers that carry a client address but that a client can write or an
 * appending proxy turns into a list. No edge-header option may name them.
 */
const CLIENT_WRITABLE_IP_HEADERS = new Set(['x-forwarded-for', 'forwarded'])

/**
 * Normalizes the name of a header the host's edge overwrites with the client
 * address, and refuses the client-writable ones. Shared by the access
 * allowlist and the rate-limit client-address resolver, so both trust the
 * same headers.
 */
export function edgeHeaderName(header: string, where: string, alternative?: string): string {
  const name = typeof header === 'string' ? header.trim().toLowerCase() : ''
  if (!name) throw new Error(`admin-kit: ${where} must name a header`)
  if (CLIENT_WRITABLE_IP_HEADERS.has(name)) {
    throw new Error(
      `admin-kit: ${where} cannot be "${name}": clients can write it. ` +
        `Name a header your edge overwrites (cf-connecting-ip)${alternative ? `, ${alternative}` : ''}.`,
    )
  }
  return name
}

/** `policies.ipAllowlist` in edge-header mode: the edge wrote the client address. */
function edgeHeaderAllowlist(cidrs: readonly string[], edgeHeader: string): Policy {
  const header = edgeHeaderName(
    edgeHeader,
    'policies.ipAllowlist edgeHeader',
    'or use trustedProxies',
  )
  const allowed = toCidrs('policies.ipAllowlist', cidrs)
  if (allowed.length === 0)
    throw new Error('admin-kit: policies.ipAllowlist needs at least one CIDR')
  return {
    id: 'ip-allowlist',
    check: ({ request }) => {
      const value = request?.headers.get(header)
      // A list means something upstream appended to it: not the single value the edge writes.
      if (!value || value.includes(',')) return false
      const client = parseIp(value)
      return client !== null && allowed.some((cidr) => inCidr(client, cidr))
    },
  }
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i += 1)
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

/** Compares two byte arrays in time that depends only on their length. */
function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}
