import {
  type AddonDefinition,
  type HostAdapter,
  type HostUser,
  type RouteDefinition,
  describeOperations,
  type UserDataProvider,
  deleteUserRows,
  pickFields,
  readUserRows,
} from '@admin-kit/core'
import * as z from 'zod'
import {
  BANNERS_CONTRACT_VERSION,
  BANNER_AUDIENCES,
  BANNER_MODEL,
  BANNER_TONES,
  DISMISSAL_MODEL,
  MAX_URL_LENGTH,
  bannerContentSchema,
  buildModels,
  type DismissalRow,
} from './model'
import { type SegmentSource, createBannersService } from './service'

/** The People add-on's id: its saved segments can target a banner. */
const PEOPLE_ADDON_ID = 'people'

export type BannerRateLimit = {
  /** Window in seconds. Default: 60. */
  window?: number
  /** Requests per window and client address on each public endpoint. Default: 120. */
  max?: number
}

/** @experimental */
export type BannersCoreOptions = {
  /** Limits `/banners/active` and `/banners/dismiss`. `false` registers none. */
  rateLimit?: BannerRateLimit | false
}

/** @experimental */
export type BannersDefinitionOptions<Ctx> = BannersCoreOptions & {
  /** Where banners and dismissals live, who is calling, and the logger. */
  host: HostAdapter<Ctx>
}

function isSegmentSource<Ctx>(api: unknown): api is SegmentSource<Ctx> {
  const candidate = api as Partial<SegmentSource<Ctx>> | undefined
  return typeof candidate?.getSegment === 'function' && typeof candidate?.isInSegment === 'function'
}

/**
 * Banners as a host-neutral add-on: in-app announcements with a draft, a
 * publication window and an audience. `wire` lets one target a People segment.
 * `banners()` is the Better Auth adapter.
 *
 * @experimental
 */
export function bannersDefinition<Ctx = unknown>(options: BannersDefinitionOptions<Ctx>) {
  // Set by `wire`, before any request runs.
  let segments: SegmentSource<Ctx> | null = null
  const service = createBannersService<Ctx>({ host: options.host, segments: () => segments })

  const id = z.string().min(1).max(255)
  const target = { id, version: z.number().int().min(1) }
  const schemas = {
    active: z.object({ path: z.string().max(MAX_URL_LENGTH).optional() }),
    dismiss: z.object({ id, revision: z.number().int().min(1) }),
    create: z.object({ content: bannerContentSchema }),
    update: z.object({ ...target, content: bannerContentSchema }),
    target: z.object(target),
  }

  const rate = options.rateLimit === false ? null : (options.rateLimit ?? {})
  const publicLimit = (key: string) =>
    rate ? { key, window: rate.window ?? 60, max: rate.max ?? 120 } : null

  const route = <Input, Output>(definition: RouteDefinition<Ctx, Input, Output>) => definition

  const routes = {
    bannersActive: route({
      id: 'bannersActive',
      method: 'GET',
      path: '/banners/active',
      auth: 'optional-user',
      input: schemas.active,
      rateLimit: publicLimit('banners-active'),
      noStore: true,
      handler: ({ ctx, input, user }) => service.active(ctx, user?.id ?? null, input.path ?? '/'),
    }),

    bannersDismiss: route({
      id: 'bannersDismiss',
      method: 'POST',
      path: '/banners/dismiss',
      auth: 'user',
      input: schemas.dismiss,
      rateLimit: publicLimit('banners-dismiss'),
      noStore: true,
      handler: ({ ctx, input, user }) => service.dismiss(ctx, signedIn(user).id, input),
    }),

    bannersConfig: route({
      id: 'bannersConfig',
      method: 'GET',
      path: '/banners/config',
      auth: 'admin',
      operation: 'banners.read',
      // `operations` differs per caller.
      noStore: true,
      handler: async ({ can }) => ({
        contractVersion: BANNERS_CONTRACT_VERSION,
        models: { banner: BANNER_MODEL, dismissal: DISMISSAL_MODEL },
        tones: [...BANNER_TONES],
        audiences: [...BANNER_AUDIENCES],
        /** Whether a banner can target a saved segment on this install. */
        segmentsAvailable: segments !== null,
        ...describeOperations('banners', can),
      }),
    }),

    bannersList: route({
      id: 'bannersList',
      method: 'GET',
      path: '/banners/list',
      auth: 'admin',
      operation: 'banners.read',
      noStore: true,
      handler: ({ ctx }) => service.list(ctx),
    }),

    bannersCreate: route({
      id: 'bannersCreate',
      method: 'POST',
      path: '/banners/create',
      auth: 'admin',
      operation: 'banners.edit',
      input: schemas.create,
      handler: ({ ctx, input, user }) => service.create(ctx, input.content, signedIn(user)),
    }),

    bannersUpdate: route({
      id: 'bannersUpdate',
      method: 'POST',
      path: '/banners/update',
      auth: 'admin',
      operation: 'banners.edit',
      input: schemas.update,
      handler: ({ ctx, input, user }) => service.update(ctx, input, signedIn(user)),
    }),

    bannersPublish: route({
      id: 'bannersPublish',
      method: 'POST',
      path: '/banners/publish',
      auth: 'admin',
      operation: 'banners.publish',
      input: schemas.target,
      handler: ({ ctx, input, user }) => service.publish(ctx, input, signedIn(user)),
    }),

    bannersWithdraw: route({
      id: 'bannersWithdraw',
      method: 'POST',
      path: '/banners/withdraw',
      auth: 'admin',
      operation: 'banners.publish',
      input: schemas.target,
      handler: ({ ctx, input, user }) => service.withdraw(ctx, input, signedIn(user)),
    }),

    bannersArchive: route({
      id: 'bannersArchive',
      method: 'POST',
      path: '/banners/archive',
      auth: 'admin',
      operation: 'banners.publish',
      input: schemas.target,
      handler: ({ ctx, input, user }) => service.archive(ctx, input, signedIn(user)),
    }),
  }

  const dismissals = (ctx: Ctx) => options.host.store<DismissalRow>(ctx, DISMISSAL_MODEL)

  const userData: UserDataProvider<Ctx> = {
    async exportUser(ctx, { userId }) {
      const found = await readUserRows(dismissals(ctx), [{ field: 'userId', value: userId }])
      return {
        records: {
          dismissals: found.rows.map((row) => pickFields(row, ['bannerId', 'createdAt'])),
        },
        truncated: found.truncated,
      }
    },
    purgeUser: (ctx, { userId }) =>
      deleteUserRows(dismissals(ctx), [{ field: 'userId', value: userId }]),
  }

  const definition = {
    id: 'banners' as const,
    api: userData,
    models: buildModels(),
    routes: Object.values(routes),
    wire(siblings: ReadonlyMap<string, AddonDefinition<Ctx>>) {
      const api = siblings.get(PEOPLE_ADDON_ID)?.api
      segments = isSegmentSource<Ctx>(api) ? api : null
    },
  } satisfies AddonDefinition<Ctx>

  return {
    ...definition,
    /** The routes by id, each with its own input and output types. */
    route: routes,
    /** The input schemas, for transports that validate before the route runs. */
    schemas,
    service,
  }
}

/** On `user` and `admin` routes `executeRoute` has already resolved the caller. */
function signedIn(user: HostUser | null): HostUser {
  return user as HostUser
}

export type BannersDefinition<Ctx = unknown> = ReturnType<typeof bannersDefinition<Ctx>>
