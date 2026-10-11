import { AdminKitProvider, WaitlistForm } from '@niway/admin-kit/react'
import '@niway/admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'

export const Route = createFileRoute('/waitlist')({ component: Waitlist })

function Waitlist() {
  return (
    <section>
      <h1>Join the waitlist</h1>
      <AdminKitProvider client={adminClient} locale="en">
        <WaitlistForm source="playground" />
      </AdminKitProvider>
    </section>
  )
}
