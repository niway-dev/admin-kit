import { AdminKitProvider, FeedbackWidget } from 'niway-admin-kit/react'
import 'niway-admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/feedback')({ component: Feedback })

// The widget is the whole integration. Signed out, it shows the shared ideas
// and asks the visitor to sign in; remount on sign-in so it reads as that person.
function Feedback() {
  const { data: session, isPending } = authClient.useSession()

  if (isPending) return <p>Loading…</p>

  return (
    <section>
      <h1>Feedback</h1>
      <AdminKitProvider key={session?.user.id ?? 'visitor'} client={adminClient} locale="en">
        <FeedbackWidget />
      </AdminKitProvider>
    </section>
  )
}
