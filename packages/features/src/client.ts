import type { ApiResult, HttpClient, AdminOperation } from '@admin-kit/core/client'
import type { BetterAuthClientPlugin } from 'better-auth'
import type { FeatureGrantRow, FeatureMode, FeatureStateRow } from './model'
import type { features } from './plugin'
import type { FeatureStats, FoundPerson, LabsEntry, ListedFeature, ListedGrant } from './service'

/**
 * The Better Auth client plugin. It adds `authClient.features.me()`,
 * `.labs()`, `.optIn(...)` and the admin calls, typed from the server plugin:
 *
 *   const authClient = createAuthClient({ plugins: [featuresClient()] })
 */
export const featuresClient = () =>
  ({
    id: 'features',
    $InferServerPlugin: {} as ReturnType<typeof features>,
    pathMethods: {
      '/features/me': 'GET',
      '/features/labs': 'GET',
      '/features/config': 'GET',
      '/features/list': 'GET',
      '/features/stats': 'GET',
      '/features/grants': 'GET',
      '/features/people': 'GET',
    },
  }) satisfies BetterAuthClientPlugin

/** `GET /features/me`: a boolean for every key the backend's registry declares. */
export type FeatureFlagsResponse<Key extends string = string> = {
  flags: Record<Key, boolean>
  version: number
}

export type FeaturesConfig = {
  models: { state: string; grant: string }
  features: { key: string; default: boolean; labs: boolean }[]
  modes: FeatureMode[]
  /** Whether `people()` can find people. Absent on a backend older than the search. */
  peopleSearch?: boolean
  /** What this admin may run, when the server has `permissions`. */
  operations?: AdminOperation[]
}

export type { FeatureStats, FoundPerson, LabsEntry, ListedFeature, ListedGrant }

export type FeaturesApi<Key extends string = string> = ReturnType<typeof createFeaturesApi<Key>>

/**
 * Typed calls for the framework-agnostic client (the admin panel and the
 * `useFeature` hook use this one). `Key` is the union of your registry keys.
 */
export function createFeaturesApi<Key extends string = string>(http: HttpClient) {
  return {
    /** Works signed out: modes and defaults only. */
    me: () => http.get<FeatureFlagsResponse<Key>>('/features/me'),
    labs: () => http.get<{ labs: (LabsEntry & { key: Key })[]; version: number }>('/features/labs'),
    optIn: (key: Key, enabled: boolean) =>
      http.post<{ optedIn: boolean; granted: boolean }>('/features/opt-in', { key, enabled }),
    config: () => http.get<FeaturesConfig>('/features/config'),
    list: () => http.get<{ features: ListedFeature[] }>('/features/list'),
    stats: () => http.get<FeatureStats>('/features/stats'),
    setState: (body: { key: Key; mode: FeatureMode; optInAllowed: boolean }) =>
      http.post<{ state: FeatureStateRow }>('/features/set-state', body),
    /** Gives a person the flag directly. Send exactly one of `userId` or `email`. */
    grant: (
      body: { key: Key } & ({ userId: string; email?: never } | { email: string; userId?: never }),
    ): Promise<ApiResult<{ grant: FeatureGrantRow; changed: boolean }>> =>
      http.post('/features/grant', body),
    revoke: (key: Key, userId: string) =>
      http.post<{ revoked: boolean }>('/features/revoke', { key, userId }),
    grants: (key: Key, query: { limit?: number; offset?: number } = {}) =>
      http.get<{ grants: ListedGrant[]; total: number; limit: number; offset: number }>(
        '/features/grants',
        { key, ...query },
      ),
    /** People whose email or name contains `q` (two characters or more), to pick for a grant. */
    people: (q: string) => http.get<{ people: FoundPerson[] }>('/features/people', { q }),
  }
}
