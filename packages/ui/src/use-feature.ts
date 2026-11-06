import { useEffect, useSyncExternalStore } from 'react'
import type { AdminKitClient, FeaturesApi } from './client'
import { useAdminKit } from './context'

/** One cache per features client: the map is fetched once, however many hooks read it. */
type Store = {
  flags: Record<string, boolean>
  refreshKey: unknown
  started: boolean
  inflight: Promise<void> | null
  listeners: Set<() => void>
}

const stores = new WeakMap<FeaturesApi, Store>()

function storeFor(api: FeaturesApi): Store {
  let store = stores.get(api)
  if (!store) {
    store = {
      flags: {},
      refreshKey: undefined,
      started: false,
      inflight: null,
      listeners: new Set(),
    }
    stores.set(api, store)
  }
  return store
}

/**
 * Reads `GET /features/me` once and caches it. A failed read keeps the last
 * good map (or nothing: a key with no answer is off, never on). Only booleans
 * are kept, so whatever else a server sends is dropped.
 */
function load(api: FeaturesApi, store: Store): Promise<void> {
  store.inflight ??= api
    .me()
    .then((result) => {
      if (!result.data) return
      const next: Record<string, boolean> = {}
      for (const [key, value] of Object.entries(result.data.flags ?? {})) {
        if (typeof value === 'boolean') next[key] = value
      }
      store.flags = next
      for (const listener of store.listeners) listener()
    })
    .catch(() => {})
    .finally(() => {
      store.inflight = null
    })
  return store.inflight
}

/** Forces a new read, for example after the person signed in or opted in. */
export function refreshFeatures(client: AdminKitClient): Promise<void> {
  const api = client.features
  return api ? load(api, storeFor(api)) : Promise.resolve()
}

export type UseFeatureOptions = {
  /** Defaults to the client of the nearest `AdminKitProvider`. */
  client?: AdminKitClient
  /**
   * Any value that changes when the person does (a user id, null when signed
   * out). A change fetches the map again; the first value only starts the cache.
   */
  refreshKey?: unknown
}

/**
 * Builds the `useFeature` hook typed from the server plugin's registry:
 *
 *   // lib/features.ts
 *   import type { featuresPlugin } from '../server/auth'
 *   export const useFeature = createUseFeature<typeof featuresPlugin>()
 *
 *   useFeature('new-editor')   // boolean
 *   useFeature('editor')       // type error
 *
 * It returns false until the map arrives and for any key the backend did not
 * send, so an unknown or unreachable flag is never on.
 */
export function createUseFeature<
  Plugin extends { registry: Record<string, unknown> } = { registry: Record<string, unknown> },
>() {
  return function useFeature(
    key: Extract<keyof Plugin['registry'], string>,
    options: UseFeatureOptions = {},
  ): boolean {
    const kit = useAdminKit()
    const api = (options.client ?? kit.client)?.features
    const store = api ? storeFor(api) : null
    const refreshKey = options.refreshKey

    useEffect(() => {
      if (!api || !store) return
      if (!store.started) {
        store.started = true
        store.refreshKey = refreshKey
        void load(api, store)
      } else if (store.refreshKey !== refreshKey) {
        store.refreshKey = refreshKey
        void load(api, store)
      }
    }, [api, store, refreshKey])

    return useSyncExternalStore(
      (listener) => {
        store?.listeners.add(listener)
        return () => store?.listeners.delete(listener)
      },
      () => store?.flags[key] === true,
      () => false,
    )
  }
}

/** The untyped hook: any key. Prefer `createUseFeature<typeof yourPlugin>()`. */
export const useFeature = createUseFeature()
