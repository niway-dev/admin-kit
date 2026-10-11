import { useEffect, useState } from 'react'
import type { AdminKitClient } from '../client'
import { Button } from '../primitives/button'
import { useAdminKit } from '../context'
import { ThemeRoot } from '../theme'

type State =
  | 'loading'
  | 'none'
  | 'requesting'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'revoked'
  | 'failed'

export type EarlyAccessButtonProps = {
  /** The named feature the user asks for, e.g. `new-editor`. */
  feature: string
  /** Defaults to the client of the nearest `AdminKitProvider`. */
  client?: AdminKitClient
}

/**
 * Asks for early access to one feature for the signed-in user, and shows where
 * the request stands. Renders nothing when the backend has no early-access
 * add-on, the same rule the admin panel follows.
 */
export function EarlyAccessButton({ feature, client: clientProp }: EarlyAccessButtonProps) {
  const kit = useAdminKit()
  const earlyAccess = (clientProp ?? kit.client)?.earlyAccess
  const { t } = kit
  const [state, setState] = useState<State>('loading')

  useEffect(() => {
    if (!earlyAccess) return
    let cancelled = false
    void earlyAccess.status(feature).then((result) => {
      if (!cancelled) setState(result.data ? result.data.status : 'none')
    })
    return () => {
      cancelled = true
    }
  }, [earlyAccess, feature])

  if (!earlyAccess) return null

  async function request() {
    if (!earlyAccess) return
    setState('requesting')
    const result = await earlyAccess.request(feature)
    setState(result.data ? result.data.status : 'failed')
  }

  const label: Record<State, string> = {
    loading: t('common.loading'),
    none: t('earlyAccess.request'),
    requesting: t('earlyAccess.requesting'),
    pending: t('earlyAccess.pending'),
    approved: t('earlyAccess.approved'),
    rejected: t('earlyAccess.rejected'),
    revoked: t('earlyAccess.revoked'),
    failed: t('earlyAccess.failed'),
  }
  const idle = state === 'none' || state === 'failed'

  return (
    <ThemeRoot accent={kit.accent}>
      <Button
        variant={idle ? 'primary' : 'secondary'}
        disabled={!idle}
        aria-live="polite"
        onClick={() => void request()}
      >
        {state === 'failed' ? `${label.failed} ${t('common.retry')}` : label[state]}
      </Button>
    </ThemeRoot>
  )
}
