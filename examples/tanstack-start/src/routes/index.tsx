import { createFileRoute, useRouter } from '@tanstack/react-router'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
  const router = useRouter()
  const { data: session, isPending } = authClient.useSession()

  if (isPending) return <p>Loading…</p>
  if (!session) return <p>You are signed out. Create an account or sign in.</p>

  return (
    <section className="stack">
      <p>
        Signed in as <strong data-testid="user-email">{session.user.email}</strong>
      </p>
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
