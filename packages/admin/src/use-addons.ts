import type { ApiError, ApiResult } from '@admin-kit/core/client'
import type { EarlyAccessConfig } from '@admin-kit/early-access/client'
import type { FeaturesConfig } from '@admin-kit/features/client'
import type { AdminKitClient } from '@admin-kit/ui'
import type { WaitlistConfig } from '@admin-kit/waitlist/client'
import { useCallback, useEffect, useState } from 'react'

/** One add-on the backend answered for, with what the panel needs to render it. */
export type Addon =
  | { id: 'waitlist'; config: WaitlistConfig; pending: number | null }
  | { id: 'earlyAccess'; config: EarlyAccessConfig; pending: number | null }
  | { id: 'features'; config: FeaturesConfig; pending: null }

export type AddonId = Addon['id']

export type AddonsState =
  | { status: 'loading' }
  | { status: 'ready'; addons: Addon[] }
  | { status: 'blocked'; reason: 'unauthorized' }
  | { status: 'blocked'; reason: 'forbidden'; policy?: string }
  | { status: 'error'; error: ApiError }

type Probe =
  | { kind: 'found'; addon: Addon }
  | { kind: 'absent' }
  | { kind: 'blocked'; reason: 'unauthorized' }
  | { kind: 'blocked'; reason: 'forbidden'; policy?: string }
  | { kind: 'error'; error: ApiError }

async function probe<C>(
  config: Promise<ApiResult<C>>,
  pending: () => Promise<number | null>,
  build: (config: C, pending: number | null) => Addon,
): Promise<Probe> {
  const result = await config
  if (!result.error) return { kind: 'found', addon: build(result.data, await pending()) }
  if (result.error.status === 401) return { kind: 'blocked', reason: 'unauthorized' }
  if (result.error.status === 403)
    return { kind: 'blocked', reason: 'forbidden', policy: result.error.policy }
  if (result.error.status === 404) return { kind: 'absent' }
  return { kind: 'error', error: result.error }
}

/**
 * Asks the backend which add-ons are installed. A 404 means "not installed"
 * and hides the section; 401 and 403 mean the whole panel is off limits; any
 * other failure is shown with a retry, never silently as an empty panel. The
 * pending count next to each add-on comes from its `stats` call; a failure
 * there only hides the count.
 */
export function useAddons(client: AdminKitClient) {
  const [state, setState] = useState<AddonsState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function run() {
      setState({ status: 'loading' })
      const probes = await Promise.all([
        client.waitlist
          ? probe(
              client.waitlist.config(),
              async () => (await client.waitlist!.stats()).data?.pending ?? null,
              (config, pending): Addon => ({ id: 'waitlist', config, pending }),
            )
          : null,
        client.earlyAccess
          ? probe(
              client.earlyAccess.config(),
              async () => (await client.earlyAccess!.stats()).data?.pending ?? null,
              (config, pending): Addon => ({ id: 'earlyAccess', config, pending }),
            )
          : null,
        client.features
          ? probe(
              client.features.config(),
              async () => null,
              (config): Addon => ({ id: 'features', config, pending: null }),
            )
          : null,
      ])
      if (cancelled) return
      const blocked = probes.find((item) => item?.kind === 'blocked')
      if (blocked?.kind === 'blocked')
        return setState(
          blocked.reason === 'forbidden'
            ? { status: 'blocked', reason: 'forbidden', policy: blocked.policy }
            : { status: 'blocked', reason: 'unauthorized' },
        )
      const failed = probes.find((item) => item?.kind === 'error')
      if (failed?.kind === 'error') return setState({ status: 'error', error: failed.error })
      const addons: Addon[] = []
      for (const item of probes) if (item?.kind === 'found') addons.push(item.addon)
      setState({ status: 'ready', addons })
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [client, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { state, retry }
}
