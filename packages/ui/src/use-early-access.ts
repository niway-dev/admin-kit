import type { EarlyAccessStatus, FeatureOf } from '@admin-kit/early-access'
import { useCallback, useEffect, useState } from 'react'
import type { AdminKitClient } from './client'
import { useAdminKit } from './context'

export type EarlyAccessFlagStatus = EarlyAccessStatus | 'none' | 'loading' | 'unavailable'

export type EarlyAccessFlag = {
  /**
   * `none` before the person asked. `unavailable` when there is no client, the
   * add-on is not installed, or nobody is signed in: all of them mean no access.
   */
  status: EarlyAccessFlagStatus
  /** True only while the person's request for the feature is approved. */
  hasAccess: boolean
  loading: boolean
  /** Asks for access and updates `status` with the answer. */
  request: () => Promise<void>
}

export type UseEarlyAccessOptions = {
  /** Defaults to the client of the nearest `AdminKitProvider`. */
  client?: AdminKitClient
}

/**
 * Builds the `useEarlyAccess` hook typed from the server plugin's `features`:
 *
 *   // lib/early-access.ts
 *   import type { earlyAccessPlugin } from '../server/auth'
 *   export const useEarlyAccess = createUseEarlyAccess<typeof earlyAccessPlugin>()
 *
 *   useEarlyAccess('cloud-beta')   // ok
 *   useEarlyAccess('beta')         // type error
 */
export function createUseEarlyAccess<
  Plugin extends { features: readonly string[] } = { features: readonly string[] },
>() {
  return function useEarlyAccess(
    feature: FeatureOf<Plugin>,
    options: UseEarlyAccessOptions = {},
  ): EarlyAccessFlag {
    const kit = useAdminKit()
    const earlyAccess = (options.client ?? kit.client)?.earlyAccess
    const [state, setState] = useState<{ feature: string; status: EarlyAccessFlagStatus } | null>(
      null,
    )

    useEffect(() => {
      if (!earlyAccess) return
      let cancelled = false
      void earlyAccess.status(feature).then((result) => {
        if (!cancelled) {
          setState({ feature, status: result.data ? result.data.status : 'unavailable' })
        }
      })
      return () => {
        cancelled = true
      }
    }, [earlyAccess, feature])

    const request = useCallback(async () => {
      if (!earlyAccess) return
      const result = await earlyAccess.request(feature)
      if (result.data) setState({ feature, status: result.data.status })
    }, [earlyAccess, feature])

    // A state recorded for another feature is stale: show loading until the new answer lands.
    const status: EarlyAccessFlagStatus = !earlyAccess
      ? 'unavailable'
      : state?.feature === feature
        ? state.status
        : 'loading'
    return { status, hasAccess: status === 'approved', loading: status === 'loading', request }
  }
}

/** The untyped hook: any feature name. Prefer `createUseEarlyAccess<typeof yourPlugin>()`. */
export const useEarlyAccess = createUseEarlyAccess()
