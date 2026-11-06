import { AdminKitProvider, EarlyAccessButton, WaitlistForm } from '@niway/admin-kit/react'
import '@niway/admin-kit/admin.css'
import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'
import { useEarlyAccess } from '../lib/early-access'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
  return (
    <AdminKitProvider client={adminClient} locale="en">
      <div className="stack">
        <section>
          <h1>Join the waitlist</h1>
          <div data-testid="waitlist-form">
            <WaitlistForm source="home" />
          </div>
        </section>
        <Account />
      </div>
    </AdminKitProvider>
  )
}

function Account() {
  const router = useRouter()
  const { data: session, isPending } = authClient.useSession()

  if (isPending) return <p>Loading…</p>
  if (!session) {
    return (
      <p>
        <Link to="/sign-in">Sign in</Link> or <Link to="/sign-up">sign up</Link> to ask for early
        access.
      </p>
    )
  }

  return (
    <section className="stack">
      <p>
        Signed in as <strong data-testid="user-email">{session.user.email}</strong>
      </p>
      <CloudBeta />
      <button
        type="button"
        data-testid="sign-out"
        onClick={async () => {
          await authClient.signOut()
          await router.invalidate()
        }}
      >
        Sign out
      </button>
    </section>
  )
}

// The area is gated by the typed hook: the content renders only for an
// approved person, and everyone else sees the request button. The server route
// /api/beta enforces the same rule where it counts.
function CloudBeta() {
  const { hasAccess, loading } = useEarlyAccess('cloud-beta')

  return (
    <div>
      <h2>Cloud beta</h2>
      {loading ? (
        <p>Loading…</p>
      ) : hasAccess ? (
        <p data-testid="beta-content">Welcome to the cloud beta.</p>
      ) : (
        <div data-testid="early-access-request">
          <EarlyAccessButton feature="cloud-beta" />
        </div>
      )}
    </div>
  )
}
