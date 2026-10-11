import { createFileRoute } from '@tanstack/react-router'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
  const { data: session, isPending } = authClient.useSession()

  if (isPending) return <p>Loading…</p>
  if (!session) return <p>You are signed out. Create an account or sign in.</p>

  return (
    <section>
      <p>
        Signed in as <strong data-testid="user-email">{session.user.email}</strong>
      </p>
      <button type="button" onClick={() => void authClient.signOut()}>
        Sign out
      </button>
    </section>
  )
}
