import {
  type Filter,
  type HookContext,
  type EmailPort,
  type HostAdapter,
  type HostUser,
  type RecordStore,
  KitError,
  fireHook,
  findGrantTarget,
} from '@admin-kit/core'
import {
  FEATURE_GRANT_MODEL,
  FEATURE_STATE_MODEL,
  type FeatureDefinition,
  type FeatureGrantRow,
  type FeatureHooks,
  type FeatureMode,
  type FeatureRegistry,
  type FeatureStateRow,
} from './model'

/** What a key with no stored state behaves like: the owner has not decided anything yet. */
const NO_STATE = { mode: 'targeted', optInAllowed: false } as const

/**
 * The effective value of one flag for one person (ADR 0702). It is pure and the
 * only place the order lives:
 *
 *   1. mode `on` is true and mode `off` is false, whatever else is set
 *   2. otherwise a grant is true
 *   3. otherwise an opt-in is true, for a `labs` key while opt-in is allowed
 *   4. otherwise the registry default
 *
 * `grant` is true for a `granted` row, or for an approved early-access entry
 * (the read-through). A signed-out caller passes `grant: false, optIn: false`.
 */
export function effectiveValue(input: {
  registryEntry: FeatureDefinition
  state: { mode: FeatureMode; optInAllowed: boolean } | null
  grant: boolean
  optIn: boolean
}): boolean {
  const { registryEntry, grant, optIn } = input
  const state = input.state ?? NO_STATE
  if (state.mode === 'on') return true
  if (state.mode === 'off') return false
  if (grant) return true
  if (registryEntry.labs === true && state.optInAllowed && optIn) return true
  return registryEntry.default
}

/**
 * Keys the early-access add-on has approved for a person. The features plugin
 * supplies it when the add-on is installed (spec D5); it is never copied.
 */
export type ExternalGrants<Ctx> = (ctx: Ctx, userId: string, keys: string[]) => Promise<Set<string>>

export type ServiceConfig<Ctx> = {
  host: HostAdapter<Ctx>
  registry: FeatureRegistry
  hooks: FeatureHooks
  /** Resolved lazily: the plugin finds the early-access add-on when Better Auth initializes. */
  externalGrants?: () => ExternalGrants<Ctx> | null
  /** Handed to hooks and actions as `ctx.email`. @experimental */
  email?: EmailPort
}

const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200
/** Enough to pick from; a longer list means the admin should type more. */
const PEOPLE_LIMIT = 10

/** A person found is granted to by id, so the search is only useful with the id lookup. */
export const canSearchPeople = <Ctx>(host: HostAdapter<Ctx>): boolean =>
  host.searchUsers !== undefined && host.findUserById !== undefined

export type FoundPerson = { id: string; email: string; name: string | null }

export type ListedFeature = {
  key: string
  default: boolean
  labs: boolean
  mode: FeatureMode
  optInAllowed: boolean
  grants: number
  optIns: number
  updatedBy: string | null
  updatedAt: Date | null
}

export type LabsEntry = { key: string; available: boolean; optedIn: boolean; granted: boolean }

export type FeatureStats = {
  total: number
  on: number
  off: number
  targeted: number
  grants: number
  optIns: number
}

export type ListedGrant = FeatureGrantRow & {
  user: { id: string; email: string; name: string | null } | null
}

export type GrantInput = { key: string; userId?: string; email?: string }

export function createFeaturesService<Ctx>({
  host,
  registry,
  hooks,
  externalGrants,
  email: emailPort,
}: ServiceConfig<Ctx>) {
  const keys = Object.keys(registry)
  const states = (ctx: Ctx): RecordStore<FeatureStateRow> =>
    host.store<FeatureStateRow>(ctx, FEATURE_STATE_MODEL)
  const grants = (ctx: Ctx): RecordStore<FeatureGrantRow> =>
    host.store<FeatureGrantRow>(ctx, FEATURE_GRANT_MODEL)
  const hookCtx = (ctx: Ctx): HookContext => ({
    request: host.request(ctx),
    logger: host.logger(ctx),
    ...(emailPort ? { email: emailPort } : {}),
  })
  const inRegistry: Filter = { field: 'key', operator: 'in', value: keys }

  function definition(key: string): FeatureDefinition {
    const entry = Object.hasOwn(registry, key) ? registry[key] : undefined
    if (!entry) throw new KitError('BAD_REQUEST', 'UNKNOWN_FEATURE', `Unknown feature "${key}"`)
    return entry
  }

  const readStates = async (ctx: Ctx) =>
    new Map(
      (await states(ctx).findMany({ where: [inRegistry], limit: keys.length })).map((row) => [
        row.key,
        row,
      ]),
    )

  /** The person's rows for every registry key, in one read. */
  const readGrants = async (ctx: Ctx, userId: string) =>
    new Map(
      (
        await grants(ctx).findMany({
          where: [{ field: 'userId', value: userId }, inRegistry],
          limit: keys.length,
        })
      ).map((row) => [row.key, row]),
    )

  /**
   * One map of key to boolean for every registry key: one read of the state
   * table and one of the person's grants. Signed-out callers (`null`) get
   * modes and defaults only.
   */
  async function evaluate(ctx: Ctx, userId: string | null): Promise<Record<string, boolean>> {
    const [stateByKey, grantByKey, external] = await Promise.all([
      readStates(ctx),
      userId ? readGrants(ctx, userId) : Promise.resolve(new Map<string, FeatureGrantRow>()),
      userId
        ? (externalGrants?.()?.(ctx, userId, keys) ?? Promise.resolve(new Set<string>()))
        : Promise.resolve(new Set<string>()),
    ])
    return Object.fromEntries(
      keys.map((key) => {
        const row = grantByKey.get(key)
        return [
          key,
          effectiveValue({
            registryEntry: registry[key]!,
            state: stateByKey.get(key) ?? null,
            grant: row?.source === 'granted' || external.has(key),
            optIn: row?.source === 'opt-in',
          }),
        ]
      }),
    )
  }

  async function isEnabled(ctx: Ctx, userId: string | null, key: string): Promise<boolean> {
    definition(key)
    return (await evaluate(ctx, userId))[key] === true
  }

  /** The Labs catalog for a signed-in person. */
  async function labs(ctx: Ctx, userId: string): Promise<LabsEntry[]> {
    const [stateByKey, grantByKey] = await Promise.all([readStates(ctx), readGrants(ctx, userId)])
    return keys
      .filter((key) => registry[key]!.labs === true)
      .map((key) => {
        const state = stateByKey.get(key)
        const row = grantByKey.get(key)
        return {
          key,
          available: state?.optInAllowed === true && state.mode !== 'off',
          optedIn: row?.source === 'opt-in',
          granted: row?.source === 'granted',
        }
      })
  }

  async function setState(
    ctx: Ctx,
    input: { key: string; mode: FeatureMode; optInAllowed: boolean },
    actor: HostUser,
  ): Promise<{ state: FeatureStateRow }> {
    const entry = definition(input.key)
    if (input.optInAllowed && entry.labs !== true) {
      throw new KitError(
        'BAD_REQUEST',
        'NOT_A_LABS_FEATURE',
        `"${input.key}" is not a labs feature, so opt-in cannot be allowed`,
      )
    }
    const store = states(ctx)
    const patch = {
      mode: input.mode,
      optInAllowed: input.optInAllowed,
      updatedBy: actor.id,
      updatedAt: new Date(),
    }
    const byKey: Filter[] = [{ field: 'key', value: input.key }]
    const updated = (await store.findOne(byKey)) ? await store.updateWhere(byKey, patch) : 0
    if (updated === 0) {
      try {
        await store.create({ key: input.key, ...patch })
      } catch (error) {
        // A concurrent first write won the unique key: ours becomes an update.
        if (!(await store.findOne(byKey))) throw error
        await store.updateWhere(byKey, patch)
      }
    }
    const state = (await store.findOne(byKey))!
    await fireHook(
      'onStateChange',
      hooks.onStateChange,
      { key: input.key, state, actor },
      hookCtx(ctx),
    )
    return { state }
  }

  async function grant(
    ctx: Ctx,
    input: GrantInput,
    actor: HostUser,
  ): Promise<{ grant: FeatureGrantRow; changed: boolean }> {
    definition(input.key)
    const target = await findGrantTarget(host, ctx, input)

    const store = grants(ctx)
    const byKey: Filter[] = [
      { field: 'userId', value: target.id },
      { field: 'key', value: input.key },
    ]
    // An opt-in row becomes a grant: one row per person and key.
    const promote = async () => {
      const changed = await store.updateWhere([...byKey, { field: 'source', value: 'opt-in' }], {
        source: 'granted',
        decidedBy: actor.id,
        // When the row became what it says it is, as the history reports it.
        createdAt: new Date(),
      })
      return changed > 0
    }

    let changed = false
    const existing = await store.findOne(byKey)
    if (existing) {
      changed = existing.source === 'opt-in' ? await promote() : false
    } else {
      try {
        await store.create({
          userId: target.id,
          key: input.key,
          source: 'granted',
          decidedBy: actor.id,
          createdAt: new Date(),
        })
        changed = true
      } catch (error) {
        if (!(await store.findOne(byKey))) throw error
        changed = await promote()
      }
    }
    const row = (await store.findOne(byKey))!
    if (changed) {
      await fireHook(
        'onGrant',
        hooks.onGrant,
        { grant: row, user: { id: target.id, email: target.email, name: target.name }, actor },
        hookCtx(ctx),
      )
    }
    return { grant: row, changed }
  }

  /** Removes an admin grant. An opt-in is the person's own choice and is not touched. */
  async function revoke(
    ctx: Ctx,
    input: { key: string; userId: string },
    actor: HostUser,
  ): Promise<{ revoked: boolean }> {
    definition(input.key)
    const removed = await grants(ctx).deleteWhere([
      { field: 'userId', value: input.userId },
      { field: 'key', value: input.key },
      { field: 'source', value: 'granted' },
    ])
    if (removed > 0) {
      await fireHook(
        'onRevoke',
        hooks.onRevoke,
        { key: input.key, userId: input.userId, actor },
        hookCtx(ctx),
      )
    }
    return { revoked: removed > 0 }
  }

  /**
   * A person turns a Labs experiment on or off for themselves. Turning on needs
   * a `labs` key with opt-in allowed and the flag not switched off; turning off
   * is always allowed and never touches an admin grant.
   */
  async function optIn(
    ctx: Ctx,
    user: HostUser,
    input: { key: string; enabled: boolean },
  ): Promise<{ optedIn: boolean; granted: boolean }> {
    const entry = definition(input.key)
    const store = grants(ctx)
    const byKey: Filter[] = [
      { field: 'userId', value: user.id },
      { field: 'key', value: input.key },
    ]

    if (!input.enabled) {
      const removed = await store.deleteWhere([...byKey, { field: 'source', value: 'opt-in' }])
      if (removed > 0) {
        await fireHook(
          'onOptIn',
          hooks.onOptIn,
          { key: input.key, enabled: false, user },
          hookCtx(ctx),
        )
      }
      const row = await store.findOne(byKey)
      return { optedIn: false, granted: row?.source === 'granted' }
    }

    const state = await states(ctx).findOne([{ field: 'key', value: input.key }])
    if (entry.labs !== true || !state?.optInAllowed || state.mode === 'off') {
      throw new KitError(
        'FORBIDDEN',
        'OPT_IN_NOT_ALLOWED',
        `Opting in to "${input.key}" is not allowed`,
      )
    }
    const existing = await store.findOne(byKey)
    if (existing)
      return { optedIn: existing.source === 'opt-in', granted: existing.source === 'granted' }
    try {
      await store.create({
        userId: user.id,
        key: input.key,
        source: 'opt-in',
        decidedBy: user.id,
        createdAt: new Date(),
      })
    } catch (error) {
      if (!(await store.findOne(byKey))) throw error
    }
    await fireHook('onOptIn', hooks.onOptIn, { key: input.key, enabled: true, user }, hookCtx(ctx))
    const row = await store.findOne(byKey)
    return { optedIn: row?.source === 'opt-in', granted: row?.source === 'granted' }
  }

  async function list(ctx: Ctx): Promise<{ features: ListedFeature[] }> {
    const stateByKey = await readStates(ctx)
    const counts = await Promise.all(
      keys.flatMap((key) =>
        (['granted', 'opt-in'] as const).map((source) =>
          grants(ctx).count([
            { field: 'key', value: key },
            { field: 'source', value: source },
          ]),
        ),
      ),
    )
    return {
      features: keys.map((key, i) => {
        const state = stateByKey.get(key)
        return {
          key,
          default: registry[key]!.default,
          labs: registry[key]!.labs === true,
          mode: state?.mode ?? NO_STATE.mode,
          optInAllowed: state?.optInAllowed ?? NO_STATE.optInAllowed,
          grants: counts[i * 2]!,
          optIns: counts[i * 2 + 1]!,
          updatedBy: state?.updatedBy ?? null,
          updatedAt: state?.updatedAt ?? null,
        }
      }),
    }
  }

  async function stats(ctx: Ctx): Promise<FeatureStats> {
    const stateByKey = await readStates(ctx)
    const modes = keys.map((key) => stateByKey.get(key)?.mode ?? NO_STATE.mode)
    const [granted, optedIn] = await Promise.all(
      (['granted', 'opt-in'] as const).map((source) =>
        grants(ctx).count([inRegistry, { field: 'source', value: source }]),
      ),
    )
    return {
      total: keys.length,
      on: modes.filter((mode) => mode === 'on').length,
      off: modes.filter((mode) => mode === 'off').length,
      targeted: modes.filter((mode) => mode === 'targeted').length,
      grants: granted!,
      optIns: optedIn!,
    }
  }

  /** Everyone with a grant or opt-in on one key, newest first, with their account. */
  async function grantsOf(
    ctx: Ctx,
    key: string,
    query: { limit?: number; offset?: number } = {},
  ): Promise<{ grants: ListedGrant[]; total: number; limit: number; offset: number }> {
    definition(key)
    const where: Filter[] = [{ field: 'key', value: key }]
    const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
    const offset = query.offset ?? 0
    const [items, total] = await Promise.all([
      grants(ctx).findMany({
        where,
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit,
        offset,
      }),
      grants(ctx).count(where),
    ])
    const userIds = [...new Set(items.map((row) => row.userId))]
    // A host without a user directory lists the grants without user details.
    const users =
      userIds.length && host.findUsersByIds ? await host.findUsersByIds(ctx, userIds) : []
    const byId = new Map(users.map((user) => [user.id, user]))
    return {
      grants: items.map((row) => {
        const user = byId.get(row.userId)
        return {
          ...row,
          user: user ? { id: user.id, email: user.email, name: user.name ?? null } : null,
        }
      }),
      total,
      limit,
      offset,
    }
  }

  /** People an admin can pick for a grant, by part of their email or name. */
  async function searchPeople(ctx: Ctx, query: string): Promise<{ people: FoundPerson[] }> {
    if (!host.searchUsers || !canSearchPeople(host)) {
      throw new KitError(
        'BAD_REQUEST',
        'USER_LOOKUP_UNAVAILABLE',
        'This host cannot search for users',
      )
    }
    const found = await host.searchUsers(ctx, query, PEOPLE_LIMIT)
    return {
      people: found
        .slice(0, PEOPLE_LIMIT)
        .map((user) => ({ id: user.id, email: user.email, name: user.name ?? null })),
    }
  }

  return {
    evaluate,
    isEnabled,
    labs,
    setState,
    grant,
    revoke,
    optIn,
    list,
    stats,
    grantsOf,
    searchPeople,
  }
}

export type FeaturesService<Ctx> = ReturnType<typeof createFeaturesService<Ctx>>
