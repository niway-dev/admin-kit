/**
 * Identity composition and client-address helpers. Host-neutral: nothing
 * here imports Better Auth or any framework.
 *
 * @experimental
 */

import type { HostAdapter, HostUser } from './host'
import type { ClientIpResolver, IdentityPort, IdentityUserRef } from './ports'

/**
 * Tries each identity provider in order and returns the first signed-in user.
 * Behind Cloudflare Access, `[cloudflareAccess, betterAuth]` lets operators in
 * through the verified edge JWT without a second login, while app users keep
 * their Better Auth sessions.
 *
 * Directory lookups go to the first provider that has them and finds a user;
 * `findUsersByIds` merges every provider's answers, first one wins per id.
 *
 * @experimental
 */
export function composeIdentity<Ctx>(providers: readonly IdentityPort<Ctx>[]): IdentityPort<Ctx> {
  if (providers.length === 0) {
    throw new Error('admin-kit: composeIdentity needs at least one identity provider')
  }
  const list = [...providers]
  const composed: IdentityPort<Ctx> = {
    id: `compose(${list.map((provider) => provider.id).join(',')})`,
    async getUser(ctx, options) {
      for (const provider of list) {
        const user = await provider.getUser(ctx, options)
        if (user) return user
      }
      return null
    },
  }

  const byId = list.filter((provider) => provider.findUserById)
  if (byId.length > 0) {
    composed.findUserById = (ctx, id) => firstFound(byId, (p) => p.findUserById!(ctx, id))
  }
  const byEmail = list.filter((provider) => provider.findUserByEmail)
  if (byEmail.length > 0) {
    composed.findUserByEmail = (ctx, email) =>
      firstFound(byEmail, (p) => p.findUserByEmail!(ctx, email))
  }
  const byIds = list.filter((provider) => provider.findUsersByIds)
  if (byIds.length > 0) {
    composed.findUsersByIds = async (ctx, ids) => {
      const found = new Map<string, IdentityUserRef>()
      let missing = [...new Set(ids)]
      for (const provider of byIds) {
        if (missing.length === 0) break
        for (const user of await provider.findUsersByIds!(ctx, missing)) {
          if (!found.has(user.id)) found.set(user.id, user)
        }
        missing = missing.filter((id) => !found.has(id))
      }
      return [...found.values()]
    }
  }
  return composed
}

async function firstFound<Ctx>(
  providers: readonly IdentityPort<Ctx>[],
  lookup: (provider: IdentityPort<Ctx>) => Promise<IdentityUserRef | null>,
): Promise<IdentityUserRef | null> {
  for (const provider of providers) {
    const user = await lookup(provider)
    if (user) return user
  }
  return null
}

/**
 * The same host with another identity: the services keep the host's store,
 * secret and request plumbing, and resolve the caller (and directory lookups)
 * through `identity`. A lookup the identity lacks is left out, so the add-ons
 * use their fallback rather than the host's own table.
 *
 * @experimental
 */
export function withIdentity<Ctx>(
  host: HostAdapter<Ctx>,
  identity: IdentityPort<Ctx>,
): HostAdapter<Ctx> {
  return {
    id: host.id,
    store: (ctx, model) => host.store(ctx, model),
    ...(host.transaction ? { transaction: host.transaction.bind(host) } : {}),
    secret: (ctx) => host.secret(ctx),
    request: (ctx) => host.request(ctx),
    logger: (ctx) => host.logger(ctx),
    getUser: (ctx, options): Promise<HostUser | null> => identity.getUser(ctx, options),
    ...(identity.findUserById ? { findUserById: identity.findUserById.bind(identity) } : {}),
    ...(identity.findUserByEmail
      ? { findUserByEmail: identity.findUserByEmail.bind(identity) }
      : {}),
    ...(identity.findUsersByIds ? { findUsersByIds: identity.findUsersByIds.bind(identity) } : {}),
  }
}

const CLIENT_WRITABLE_HEADERS = new Set(['x-forwarded-for', 'forwarded', 'x-real-ip'])

/**
 * Reads the client address from one header your edge overwrites on every
 * request. `x-forwarded-for`, `forwarded` and `x-real-ip` are refused: a client
 * can send them, and an appending proxy turns them into lists. A value that
 * is a list is treated as absent for the same reason.
 *
 * @experimental
 */
export function trustedHeaderClientIp(header: string): ClientIpResolver {
  const name = typeof header === 'string' ? header.trim().toLowerCase() : ''
  if (!name) throw new Error('admin-kit: trustedHeaderClientIp needs a header name')
  if (CLIENT_WRITABLE_HEADERS.has(name)) {
    throw new Error(
      `admin-kit: trustedHeaderClientIp cannot read "${name}": clients can write it. ` +
        'Name a header your edge overwrites, such as cf-connecting-ip.',
    )
  }
  return (request) => {
    const value = request.headers.get(name)?.trim()
    if (!value || value.includes(',')) return null
    return value
  }
}

/**
 * The client address Cloudflare writes on every request (`cf-connecting-ip`).
 * Only trust it when the origin is reachable through Cloudflare alone.
 *
 * @experimental
 */
export const cloudflareClientIp: ClientIpResolver = trustedHeaderClientIp('cf-connecting-ip')
