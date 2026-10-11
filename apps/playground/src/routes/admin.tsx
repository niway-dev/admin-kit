import { AdminPanel } from '@niway/admin-kit/admin'
import '@niway/admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'

export const Route = createFileRoute('/admin')({ component: Admin })

// The whole integration: one component, one stylesheet. No StyleX, no Babel,
// no PostCSS plugin in this app's build.
function Admin() {
  return (
    <AdminPanel
      client={adminClient}
      branding={{ appName: 'Playground admin', accent: '#4f46e5' }}
      locale="en"
    />
  )
}
