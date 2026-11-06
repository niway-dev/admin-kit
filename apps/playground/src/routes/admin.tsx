import { AdminPanel } from '@niway/admin-kit/admin'
import '@niway/admin-kit/admin.css'
import { createFileRoute } from '@tanstack/react-router'
import { adminClient } from '../lib/admin-client'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/admin')({ component: Admin })

// The whole integration: one component, one stylesheet. No StyleX, no Babel,
// no PostCSS plugin in this app's build. The panel fills the screen, so the
// app shell hides its own header on this route.
function Admin() {
  const { data: session } = authClient.useSession()
  return (
    <AdminPanel
      client={adminClient}
      branding={{ appName: 'Playground admin', accent: '#6C2BFF' }}
      locale="en"
      backHref="/"
      signInHref="/sign-in"
      user={session ? { name: session.user.name, email: session.user.email } : undefined}
    />
  )
}
