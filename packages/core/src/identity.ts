/**
 * Identity composition and client-address helpers. Host-neutral: nothing
 * here imports Better Auth or any framework.
 *
 * @experimental
 */

import { normalizeEmail } from './email'
import { KitError, type HostAdapter, type HostUser } from './host'
import { edgeHeaderName } from './policies'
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
  const searchable = list.filter((provider) => provider.searchUsers)
  if (searchable.length > 0) {
    composed.searchUsers = async (ctx, query, limit) => {
      const found = new Map<string, IdentityUserRef>()
      for (const provider of searchable) {
        if (found.size >= limit) break
        for (const user of await provider.searchUsers!(ctx, query, limit)) {
          if (!found.has(user.id)) found.set(user.id, user)
        }
      }
      return [...found.values()].slice(0, limit)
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
    ...(identity.searchUsers ? { searchUsers: identity.searchUsers.bind(identity) } : {}),
  }
}

/**
 * Reads the client address from one header your edge overwrites on every
 * request: `cf-connecting-ip` on Cloudflare, or `x-real-ip` set by your own
 * proxy. `x-forwarded-for` and `forwarded` are refused, as in
 * `policies.ipAllowlist({ edgeHeader })`: a client can send them, and an
 * appending proxy turns them into lists. A value that is a list is treated as
 * absent for the same reason. Only safe when clients cannot reach the origin
 * without passing that edge.
 *
 * @experimental
 */
export function trustedHeaderClientIp(header: string): ClientIpResolver {
  const name = edgeHeaderName(header, 'trustedHeaderClientIp')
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

/**
 * Resolves the person an admin grant is for, by `userId` or `email`, through
 * the identity's directory. An unknown person is a 404. A host whose identity
 * cannot do that lookup gets a 400: the grant hooks need the person's email,
 * so the kit never grants to an id it cannot resolve.
 *
 * @experimental
 */
export async function findGrantTarget<Ctx>(
  identity: Pick<IdentityPort<Ctx>, 'findUserById' | 'findUserByEmail'>,
  ctx: Ctx,
  input: { userId?: string; email?: string },
): Promise<IdentityUserRef> {
  const byId = input.userId !== undefined
  const lookup = byId ? identity.findUserById : identity.findUserByEmail
  if (!lookup) {
    throw new KitError(
      'BAD_REQUEST',
      'USER_LOOKUP_UNAVAILABLE',
      `This host cannot find users by ${byId ? 'id' : 'email'}`,
    )
  }
  const user = await lookup.call(
    identity,
    ctx,
    byId ? input.userId! : normalizeEmail(input.email ?? ''),
  )
  if (!user) throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'No such user')
  return user
}
