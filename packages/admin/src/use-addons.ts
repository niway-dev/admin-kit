import type { BannersConfig } from '@admin-kit/banners/client'
import type { ApiError, ApiResult } from '@admin-kit/core/client'
import type { EarlyAccessConfig } from '@admin-kit/early-access/client'
import type { FeaturesConfig } from '@admin-kit/features/client'
import type { FeedbackConfig } from '@admin-kit/feedback/client'
import type { PeopleConfig } from '@admin-kit/people/client'
import type { AdminKitClient } from '@admin-kit/ui'
import type { WaitlistConfig } from '@admin-kit/waitlist/client'
import { useCallback, useEffect, useRef, useState } from 'react'

/** One add-on the backend answered for, with what the panel needs to render it. */
export type Addon =
  | { id: 'waitlist'; config: WaitlistConfig; pending: number | null }
  | { id: 'earlyAccess'; config: EarlyAccessConfig; pending: number | null }
  | { id: 'features'; config: FeaturesConfig; pending: null }
  | { id: 'people'; config: PeopleConfig; pending: number | null }
  | { id: 'banners'; config: BannersConfig; pending: null }
  | { id: 'feedback'; config: FeedbackConfig; pending: number | null }

export type AddonId = Addon['id']

/** An add-on the backend could not answer for, other than with 401, 403 or 404. */
export type FailedAddon = { id: AddonId; error: ApiError }

export type AddonsState =
  | { status: 'loading' }
  | {
      status: 'ready'
      addons: (Addon | FailedAddon)[]
      /** Installed add-ons this admin's role may not open. */
      hidden: number
    }
  | { status: 'blocked'; reason: 'unauthorized' }
  | { status: 'blocked'; reason: 'forbidden'; policy?: string }

type Probe =
  | { kind: 'found'; addon: Addon }
  | { kind: 'absent' }
  | { kind: 'hidden' }
  | { kind: 'blocked'; reason: 'unauthorized' }
  | { kind: 'blocked'; reason: 'forbidden'; policy?: string }
  | { kind: 'error'; addon: FailedAddon }

/**
 * A request that never reaches the server rejects instead of answering. It is a
 * failure like any other, with no message of its own to show.
 */
const unreachable = (): ApiResult<never> => ({
  data: null,
  error: { status: 0, code: 'UNREACHABLE', message: '' },
})

async function probe<C>(
  id: AddonId,
  config: Promise<ApiResult<C>>,
  pending: () => Promise<number | null>,
  build: (config: C, pending: number | null) => Addon,
): Promise<Probe> {
  const result = await config.catch(unreachable)
  if (!result.error)
    return { kind: 'found', addon: build(result.data, await pending().catch(() => null)) }
  if (result.error.status === 401) return { kind: 'blocked', reason: 'unauthorized' }
  // A caller who passed the admin check but not this module's: only it is hidden.
  // Any other 403 still puts the whole panel off limits.
  if (result.error.status === 403 && result.error.code === 'OPERATION_DENIED')
    return { kind: 'hidden' }
  if (result.error.status === 403)
    return { kind: 'blocked', reason: 'forbidden', policy: result.error.policy }
  if (result.error.status === 404) return { kind: 'absent' }
  return { kind: 'error', addon: { id, error: result.error } }
}

const ADDON_IDS: readonly AddonId[] = [
  'waitlist',
  'earlyAccess',
  'features',
  'people',
  'banners',
  'feedback',
]

/** Asks one add-on; `null` when the client has no API for it. */
function probeAddon(client: AdminKitClient, id: AddonId): Promise<Probe> | null {
  if (id === 'waitlist') {
    const api = client.waitlist
    return api
      ? probe(
          id,
          api.config(),
          async () => (await api.stats()).data?.pending ?? null,
          (config, pending): Addon => ({ id, config, pending }),
        )
      : null
  }
  if (id === 'earlyAccess') {
    const api = client.earlyAccess
    return api
      ? probe(
          id,
          api.config(),
          async () => (await api.stats()).data?.pending ?? null,
          (config, pending): Addon => ({ id, config, pending }),
        )
      : null
  }
  if (id === 'people') {
    const api = client.people
    if (!api) return null
    const config = api.config()
    return probe(
      id,
      config,
      async () => (await config).data?.counts.pendingInvitations ?? null,
      (found, pending): Addon => ({ id, config: found, pending }),
    )
  }
  if (id === 'banners') {
    const api = client.banners
    return api
      ? probe(
          id,
          api.config(),
          async () => null,
          (config): Addon => ({ id, config, pending: null }),
        )
      : null
  }
  if (id === 'feedback') {
    const api = client.feedback
    if (!api) return null
    const config = api.config()
    return probe(
      id,
      config,
      async () => (await config).data?.counts.unreviewed ?? null,
      (found, pending): Addon => ({ id, config: found, pending }),
    )
  }
  const api = client.features
  return api
    ? probe(
        id,
        api.config(),
        async () => null,
        (config): Addon => ({ id, config, pending: null }),
      )
    : null
}

const blockedState = (blocked: Extract<Probe, { kind: 'blocked' }>): AddonsState =>
  blocked.reason === 'forbidden'
    ? { status: 'blocked', reason: 'forbidden', policy: blocked.policy }
    : { status: 'blocked', reason: 'unauthorized' }

/**
 * Asks the backend which add-ons are installed. A 404 means "not installed"
 * and a 403 `OPERATION_DENIED` "not for this role": both hide the section.
 * A 401 or any other 403 means the whole panel is off limits; any other
 * failure is reported for that add-on, so the panel can show it with a retry,
 * never silently as an empty panel. The pending count next to each add-on comes
 * from its `stats` call; a failure there only hides the count.
 *
 * `retry` starts over, through the loading state. `retryAddon` asks one add-on
 * again while everything else stays as it is; `retrying` holds the ones in
 * flight.
 */
export function useAddons(client: AdminKitClient) {
  const [state, setState] = useState<AddonsState>({ status: 'loading' })
  const [retrying, setRetrying] = useState<ReadonlySet<AddonId>>(new Set())
  const [attempt, setAttempt] = useState(0)
  // Identifies the run in force, so that an answer to an older one is dropped.
  const current = useRef<object | null>(null)

  useEffect(() => {
    const token = {}
    current.current = token
    async function run() {
      setState({ status: 'loading' })
      setRetrying(new Set())
      const probes = await Promise.all(ADDON_IDS.map((id) => probeAddon(client, id)))
      if (current.current !== token) return
      const blocked = probes.find((item) => item?.kind === 'blocked')
      if (blocked?.kind === 'blocked') return setState(blockedState(blocked))
      const addons: (Addon | FailedAddon)[] = []
      for (const item of probes)
        if (item?.kind === 'found' || item?.kind === 'error') addons.push(item.addon)
      const hidden = probes.filter((item) => item?.kind === 'hidden').length
      setState({ status: 'ready', addons, hidden })
    }
    void run()
    return () => {
      current.current = null
    }
  }, [client, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  const retryAddon = useCallback(
    async (id: AddonId) => {
      const token = current.current
      setRetrying((ids) => new Set(ids).add(id))
      const result = await probeAddon(client, id)
      if (current.current !== token) return
      setRetrying((ids) => new Set([...ids].filter((other) => other !== id)))
      if (result?.kind === 'blocked') return setState(blockedState(result))
      const addon = result?.kind === 'found' || result?.kind === 'error' ? [result.addon] : []
      setState((previous) =>
        // Another add-on's retry may have blocked the panel in the meantime.
        previous.status === 'ready'
          ? {
              ...previous,
              hidden: previous.hidden + (result?.kind === 'hidden' ? 1 : 0),
              addons: previous.addons.flatMap((other) => (other.id === id ? addon : [other])),
            }
          : previous,
      )
    },
    [client],
  )

  return { state, retry, retryAddon, retrying }
}
