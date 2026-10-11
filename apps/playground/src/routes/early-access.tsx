import { AdminKitProvider, EarlyAccessButton } from '@niway/admin-kit/react'
import '@niway/admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'
import { useEarlyAccess } from '../lib/early-access'

export const Route = createFileRoute('/early-access')({ component: EarlyAccess })

function EarlyAccess() {
  const { data: session, isPending } = authClient.useSession()

  if (isPending) return <p>Loading…</p>
  if (!session) return <p>Sign in to ask for early access.</p>

  return (
    <section>
      <h1>Cloud beta</h1>
      <AdminKitProvider client={adminClient} locale="en">
        <Gate />
      </AdminKitProvider>
    </section>
  )
}

// The page is gated by the typed hook: the demo content renders only for an
// approved person, and everyone else sees the request button.
function Gate() {
  const { hasAccess, loading } = useEarlyAccess('cloud-beta')

  if (loading) return <p>Loading…</p>
  if (hasAccess) return <p data-testid="beta-content">Welcome to the cloud beta.</p>
  return <EarlyAccessButton feature="cloud-beta" />
}
