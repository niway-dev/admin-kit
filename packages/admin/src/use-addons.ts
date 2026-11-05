import type { ApiError } from '@admin-kit/core/client'
import type { FeaturesConfig } from '@admin-kit/features/client'
import type { AdminKitClient } from '@admin-kit/ui'
import type { WaitlistConfig } from '@admin-kit/waitlist/client'
import { useCallback, useEffect, useState } from 'react'

/** One add-on the backend answered for, with what the panel needs to render it. */
export type Addon =
  | { id: 'waitlist'; config: WaitlistConfig }
  | { id: 'features'; config: FeaturesConfig }

export type AddonsState =
  | { status: 'loading' }
  | { status: 'ready'; addons: Addon[] }
  | { status: 'blocked'; reason: 'unauthorized' }
  | { status: 'blocked'; reason: 'forbidden'; policy?: string }
  | { status: 'error'; error: ApiError }

/**
 * Asks the backend which add-ons are installed. A 404 means "not installed"
 * and hides the section; 401 and 403 mean the whole panel is off limits; any
 * other failure is shown with a retry, never silently as an empty panel.
 */
export function useAddons(client: AdminKitClient) {
  const [state, setState] = useState<AddonsState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function probe() {
      setState({ status: 'loading' })
      const addons: Addon[] = []
      const probes = [
        client.waitlist &&
          (async () => ({ id: 'waitlist' as const, result: await client.waitlist!.config() })),
        client.features &&
          (async () => ({ id: 'features' as const, result: await client.features!.config() })),
      ]
      for (const probe of probes) {
        if (!probe) continue
        const { id, result } = await probe()
        if (cancelled) return
        if (result.data) addons.push({ id, config: result.data } as Addon)
        else if (result.error.status === 401)
          return setState({ status: 'blocked', reason: 'unauthorized' })
        else if (result.error.status === 403)
          return setState({
            status: 'blocked',
            reason: 'forbidden',
            policy: result.error.policy,
          })
        else if (result.error.status !== 404)
          return setState({ status: 'error', error: result.error })
      }
      setState({ status: 'ready', addons })
    }
    void probe()
    return () => {
      cancelled = true
    }
  }, [client, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { state, retry }
}
