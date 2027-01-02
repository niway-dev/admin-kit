import { AdminKitProvider, WaitlistForm, WaitlistReferral } from 'niway-admin-kit/react'
import 'niway-admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'

export const Route = createFileRoute('/waitlist')({
  // `ref` is a friend's share code; `token` is the status link from the join email.
  validateSearch: (search: Record<string, unknown>): { ref?: string; token?: string } => ({
    ...(typeof search.ref === 'string' ? { ref: search.ref } : {}),
    ...(typeof search.token === 'string' ? { token: search.token } : {}),
  }),
  component: Waitlist,
})

function Waitlist() {
  const { ref, token } = Route.useSearch()
  return (
    <section>
      <h1>{token ? 'Your place on the waitlist' : 'Join the waitlist'}</h1>
      <AdminKitProvider client={adminClient} locale="en">
        {token ? (
          <WaitlistReferral
            token={token}
            shareUrl={(code) => `${window.location.origin}/waitlist?ref=${code}`}
          />
        ) : (
          <WaitlistForm source="playground" referral={ref} />
        )}
      </AdminKitProvider>
    </section>
  )
}
